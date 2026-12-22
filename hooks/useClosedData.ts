// hooks/useClosedData.ts
// FIXED: same pattern as usePipelineData
//   1. fetchData(showSpinner) — only shows spinner on initial load
//   2. updateColumn uses optimistic update with applyColumnChange()
//      that mirrors mapClosedToPipelineFields in the PATCH route
//   3. On success: NO refetch (state already correct)
//   4. On failure: silent rollback via snapshot
//   5. updatePaidCollab / updateCampaignType: same pattern

import { primaryMethod, type AffiliateSetup } from "@/lib/affiliate-setup"
import type { AdCode } from "@/lib/ads-setup"
import { deliverablesForDeal, isUgcDeal, type Deal, type DealInput } from "@/lib/deal-posts"
import type { Collab } from "@/lib/collab-types"
import { postsProgress } from "@/lib/post-tracker/completion"
import { useCallback, useRef, useState } from "react"
import {
  useCachedFetch,
  getCachedData,
  setCachedData,
  markCacheWrite,
  beginExternalRequest,
  endExternalRequest,
  beginKeyWrite,
  endKeyWrite,
  beginRowWrite,
  rowFetch,
  isLatestRowWrite,
} from "@/lib/data-cache"
import { invalidateInfluencerDerivedCaches, closedCacheKey } from "@/lib/cache-invalidation"
import { parseMetricInput } from "@/lib/post-tracker-status"
import { contentReviewed, isUgcOnly, withoutPostUsageRights, type CampaignDeliverable } from "@/lib/deliverables"
import type { PayStructure, OrderProduct } from "@/lib/pipeline-transitions"
import { mutationErrorMessage } from "@/lib/user-facing-error"

/** Stable empty reference used before the first payload arrives. */
const EMPTY_CLOSED: ClosedInfluencer[] = []

// Re-exported, not redeclared: lib/post-tracker-status.ts owns this union and
// the mapping that turns each value into DB fields, so a column added there is
// immediately known here rather than needing the same list edited twice.
export type { ClosedColumn } from "@/lib/post-tracker-status"
import { CLOSED_COLUMNS, type ClosedColumn } from "@/lib/post-tracker-status"

export type UsageRightsPatch = { usageRights?: "granted" | "not_granted"; usageRightsPeriod?: string }

export type AddAffiliateInput = { affiliateSetup: AffiliateSetup; commissionRate?: number | null; commissionFixed?: number | null }

export interface ClosedInfluencer {
  id: string
  influencerId: string
  campaignId: string | null
  campaignName: string | null

  influencer: string
  handle: string
  platform: string
  followers: string
  followerCount: number
  /** Profile averages from the lookup. */
  avgLikes?: number | null
  avgComments?: number | null
  avgViews?: number | null
  engagementRate: string
  niche: string
  location: string
  email: string
  profileImageUrl: string | null
  bio: string

  closedStatus: ClosedColumn

  contactStatus: string
  stage: number | null
  orderStatus: string | null
  contentPosted: boolean
  approvalStatus: string | null
  approvalNotes: string | null

  scriptStatus: string | null
  contentStatus: string | null

  agreedRate: number | null
  /** Commission rate (%), if set. */
  commissionRate?: number | null
  /** A fixed commission per sale (INS-045); null when it's a %. */
  commissionFixed?: number | null
  /** From the Attribution tab, for "Affiliate link missing" (INS-045). */
  affiliateLink?: string | null
  coupon?: string | null
  currency: string | null
  deliverables: string | null
  deadline: string | null
  notes: string

  /** Seeding / Gifting / UGC (lib/collab-types); old values are mapped by the route. */
  campaignType: string | null
  /** Type + Paid / Affiliate add-ons. */
  collab: Collab | null
  /** Usage rights "For how long?" (INS-040); "" = not discussed yet. */
  usageRightsPeriod?: string
  /** When UGC content first arrived; the period counts from it if nothing is posted. */
  contentReceivedAt?: string | null

  productDetails: string | null
  /** Platforms + posts required by format (INS-036); null on older deals. */
  deal: Deal | null
  /** Ad codes with expiry (INS-046). */
  adCodes?: AdCode[]
  shippedAt: string | null
  deliveredAt: string | null
  trackingNumber: string | null
  usageRights?: string | null
  driveLink?: string | null

  postUrl: string | null
  postedAt: string | null
  /**
   * Number of posts Automatic Post Detection has found for this influencer.
   * Counted from DetectedPost by the closed list route. 0 when detection has
   * found nothing yet or was never enabled.
   */
  detectedPostCount: number
  /** When detection last found a post, or null if it never has. */
  latestDetectedAt: string | null
  likesCount: number
  commentsCount: number
  engagementCount: number
  /** Post views — fetched from the post link or detection, or typed by hand. */
  viewsCount: number

  paidCollabData: PaidCollabData | null
  /** Marked completed from the Posted column — shown in the Completed column. */
  completed: boolean
  needsReview?: boolean
  /** Set when moved to No post automatically after 10 days. */
  autoNoPostAt?: string | null
  /** No post, 90+ days after delivery with no post (INS-015). Null = Late. */
  noPostLostAt?: string | null
  /** When the No post clock started (the delivery date). */
  noPostSince?: string | null

  internalRating: number | null
  lastContact: string
  createdAt: string
}

export interface PaidCollabData {
  contractEnabled: boolean
  contractStatus: string
  contractLink: string
  scriptEnabled: boolean
  postStatus: string
  deliverables: CollabDeliverable[]
  /** Unused: the fee is the agreed_rate column. */
  agreedRate?: number
  payStructure: PayStructure
  /** Per milestone: unpaid | due | paid */
  milestoneStatuses: string[]
  milestoneProofLinks: string[]
  paymentMethod?: string
}

// One shape for campaign deliverables everywhere — see lib/deliverables.ts.
export type CollabDeliverable = CampaignDeliverable

/**
 * Result of a stage move. An object rather than a bare boolean so the caller
 * can distinguish "the write failed" from "Posted is terminal, and a reset
 * would be needed" — the two need different UI.
 */
export interface UpdateColumnResult {
  ok: boolean
  /** True when the server refused because the row is already Posted. */
  terminal?: boolean
  /** True when a reset was attempted without permission. */
  forbidden?: boolean
  /** Completed refused: not every required post is delivered (INS-037). */
  reasonRequired?: boolean
  error?: string
}

export interface OrderDetailsFields {
  /** Human-typed product note — kept separate from the Shopify-order JSON
   *  that shares the same underlying column. */
  note?: string
  /** Also rewrites `note` with the names. */
  products?: OrderProduct[]
  trackingNumber?: string
  shippedAt?: string
  deliveredAt?: string
  deadline?: string
  currency?: string
  deliverables?: string
  /** BrandInfluencer.notes — unrelated to `note` (singular) above. */
  notes?: string
}

export interface PostMetricsResult {
  ok: boolean
  likes: number | null
  comments: number | null
  views: number | null
  /** Each fetched deliverable's own metrics, by its position in the list. */
  deliverables?: { index: number; likes: number | null; comments: number | null; views: number | null }[]
  /** Set when nothing was fetched: add-on off, no link, provider error… */
  error?: string
}

export interface PostDetailsFields {
  postUrl?: string
  postedAt?: string
  likes?: string
  comments?: string
  engagement?: string
  views?: string
  internalRating?: string
  /** Rollup applied to every deliverable — see the route's own comment. */
  scriptStatus?: string
  contentStatus?: string
  /** Full deliverables write (per-deliverable post links); supersedes the rollup. */
  paidCollabData?: PaidCollabData
  /** No-deliverable case only. */
  usageRights?: string
  driveLink?: string
}

interface UseClosedDataReturn {
  data: ClosedInfluencer[]
  isLoading: boolean
  error: string | null
  /**
   * True only once a read has failed AND no automatic retry is still coming.
   * Gate any visible fallback on this, not on `error` — a transient blip that
   * is still being retried should leave the page's own neutral state alone.
   */
  hasGivenUp: boolean
  updateColumn: (
    id: string,
    newColumn: ClosedColumn,
    options?: { resetWorkflow?: boolean; deferDerivedInvalidation?: boolean; notes?: string }
  ) => Promise<UpdateColumnResult>
  /** `agreedRate`: null clears. */
  updatePaidCollab: (id: string, paidCollabData: PaidCollabData, agreedRate?: number | null) => Promise<boolean>
  /** "Mark as completed" on a Posted row — moves it to the Completed column. */
  /** `reason` marks Completed early, with fewer posts than owed (owners/managers). */
  markCompleted: (id: string, completed: boolean, reason?: string) => Promise<UpdateColumnResult>
  updateCampaignType: (id: string, campaignType: string) => Promise<boolean>
  /** "Edit deal": platforms + posts required by format (INS-036). */
  updateDeal: (id: string, deal: DealInput) => Promise<boolean>
  /** Usage rights Yes / No (INS-039) and "For how long?" (INS-040) for the whole deal. */
  updateUsageRights: (id: string, patch: UsageRightsPatch) => Promise<boolean>
  /** Tick Affiliate after the deal (INS-045). */
  addAffiliate: (id: string, input: AddAffiliateInput) => Promise<{ ok: boolean; error?: string }>
  /** Tick Paid after the deal, with its fee (INS-044). */
  addPaid: (id: string, agreedRate: number, currency: string) => Promise<{ ok: boolean; error?: string }>
  /** Replace the ad codes (INS-046). */
  updateAdCodes: (id: string, adCodes: AdCode[]) => Promise<boolean>
  updatePostUrl: (id: string, postUrl: string) => Promise<boolean>
  updateOrderDetails: (id: string, fields: OrderDetailsFields) => Promise<boolean>
  /**
   * Post tab's Save: persists every manual post field in one write, and — when
   * `markPosted` is set and a post URL is present (this call's own field or
   * whatever is already stored) — moves closedStatus to "Posted" in the SAME
   * request, through the identical stage-mapping the Stage dropdown uses. One
   * request means one place either both happen or neither does; the server's
   * "Posted needs proof of a post" / "Posted is terminal" guards still apply.
   */
  updatePostDetails: (
    id: string,
    fields: PostDetailsFields,
    options?: { markPosted?: boolean }
  ) => Promise<UpdateColumnResult>
  /**
   * Fetch Likes, Comments and Views from the row's post link(s) and store them
   * (POST /api/post-tracker/metrics). Called after a link is saved; the board's
   * cached row is updated in place, so no refresh is needed.
   */
  refreshPostMetrics: (id: string) => Promise<PostMetricsResult>
  /** True while at least one write is in flight — drives the saving indicator. */
  isSaving: boolean
  /** True when the write that just finished failed, so the pill skips "Saved". */
  saveFailed: boolean
  /** Processing wording for the write in flight; null takes "Saving changes…". */
  saveMessage: string | null
  refetch: () => void
}

/** Mirrors the closed PATCH route's product_details write. */
function withOrderProducts(productDetails: string | null, fields: Pick<OrderDetailsFields, "note" | "products">): string {
  let details: Record<string, unknown>
  try { details = JSON.parse(productDetails || "{}") ?? {} } catch { details = { note: productDetails } }
  if (fields.note !== undefined) details.note = fields.note
  if (fields.products !== undefined) {
    const products = fields.products.filter(p => p.name.trim() || p.unitCost != null).map(p => ({ ...p, name: p.name.trim() }))
    details.products = products
    details.note = products.map(p => p.name).filter(Boolean).join("\n")
  }
  return JSON.stringify(details)
}

// ─── Infer script/content status from paidCollabData ─────────────────────────
function inferContentStatuses(inf: { paidCollabData?: PaidCollabData | null }) {
  const paid = inf.paidCollabData
  if (!paid?.deliverables?.length) return { scriptStatus: null, contentStatus: null }

  // "n_a" (N/A — this collab has no script / content review step) is neutral:
  // all N/A rolls up to N/A, otherwise it is ignored so it neither blocks
  // "approved" nor counts as pending.
  const rollup = (values: string[]) => {
    if (values.every((s) => s === "n_a")) return "n_a"
    const relevant = values.filter((s) => s !== "n_a")
    return relevant.every((s) => s === "approved")
      ? "approved"
      : relevant.some((s) => ["pending", "revision_requested"].includes(s))
      ? "pending"
      : null
  }

  return {
    scriptStatus:  rollup(paid.deliverables.map((d) => d.scriptStatus)),
    contentStatus: rollup(paid.deliverables.map((d) => d.contentStatus)),
  }
}

// ─── Mirror of mapClosedToPipelineFields in the PATCH route ──────────────────
// Keeps optimistic state 100% in sync with what the server will persist.
function applyColumnChange(
  item: ClosedInfluencer,
  newColumn: ClosedColumn
): ClosedInfluencer {
  const now = new Date().toISOString()
  item = newColumn === "No post" && item.closedStatus === "No post"
    ? item
    : { ...item, autoNoPostAt: null, noPostLostAt: null, noPostSince: null }

  switch (newColumn) {
    case "For Order Creation":
      return {
        ...item,
        closedStatus:   "For Order Creation",
        contactStatus:  "for_order_creation",
        stage:          5,
        orderStatus:    "pending",
        shippedAt:      null,
        deliveredAt:    null,
        contentPosted:  false,
        postedAt:       null,
        approvalStatus: "Approved",
        approvalNotes:  null,
      }

    case "In-Transit":
      return {
        ...item,
        closedStatus:   "In-Transit",
        contactStatus:  "for_order_creation",
        stage:          6,
        orderStatus:    "shipped",
        shippedAt:      item.shippedAt || now,
        deliveredAt:    null,
        contentPosted:  false,
        postedAt:       null,
        approvalStatus: "Approved",
      }

    case "Delivered":
      return {
        ...item,
        closedStatus:   "Delivered",
        contactStatus:  "for_order_creation",
        stage:          7,
        orderStatus:    "delivered",
        shippedAt:      item.shippedAt || null,
        deliveredAt:    item.deliveredAt || now,
        contentPosted:  false,
        postedAt:       null,
        approvalStatus: "Approved",
      }

    case "Posted":
      return {
        ...item,
        closedStatus:   "Posted",
        contactStatus:  "for_order_creation",
        stage:          8,
        orderStatus:    "delivered",
        shippedAt:      item.shippedAt || null,
        deliveredAt:    item.deliveredAt || now,
        contentPosted:  true,
        postedAt:       item.postedAt || now,
        approvalStatus: "Approved",
      }

    // Mirrors mapClosedToPipelineFields' No post case: not an exit (INS-015),
    // order dates kept. Late until the 90-day rule marks it Lost.
    case "No post": {
      const stage = item.stage === 6 || item.stage === 7 || item.stage === 9
        ? item.stage
        : item.deliveredAt ? 7 : item.shippedAt ? 6 : 5
      return {
        ...item,
        closedStatus:   "No post",
        contactStatus:  "for_order_creation",
        stage,
        contentPosted:  false,
        postedAt:       null,
        approvalStatus: "Approved",
        noPostLostAt:   null,
        noPostSince:    item.closedStatus === "No post" ? item.noPostSince ?? null : item.deliveredAt ?? now,
      }
    }

    // Mirrors mapClosedToPipelineFields' Issues case (lib/post-tracker-status):
    // stage 9, dates kept. Without this the optimistic update was a no-op and
    // the card only reached Issues after the next refetch.
    case "Issues":
      return {
        ...item,
        closedStatus:   "Issues",
        contactStatus:  "for_order_creation",
        stage:          9,
        contentPosted:  false,
        postedAt:       null,
        approvalStatus: "Approved",
      }

    default:
      return item
  }
}

// The canonical list, not a copy.
//
// This WAS a hand-written literal, and because `ClosedColumn[]` only constrains
// each element to be a member of the union — never that every member is
// present — adding "Issues" to the union left this array silently short and
// typechecked clean. The guard below then rejected a status the API was
// legitimately returning. Deriving it from CLOSED_COLUMNS means a column added
// to the union cannot go missing here again.
const VALID_COLUMNS = CLOSED_COLUMNS

// ─── Map raw API item to ClosedInfluencer ─────────────────────────────────────
// The API's closedStatus is authoritative and is used verbatim. There is no
// client-side derivation and no default.
//
// This is where the "Posted reverts to For Order Creation after refresh" bug
// lived. The previous version re-derived the column on every load:
//
//     inf.closedStatus === "For Order Creation" ||
//     inf.contactStatus === "for_order_creation"   ← the bug
//       ? "For Order Creation"
//       : inf.closedStatus || "For Order Creation"
//
// Every non-exit stage maps to contact_status "for_order_creation" in the DB
// (see mapClosedToPipelineFields) — that column tracks the PIPELINE phase, not
// the Post Tracker stage. So a correctly saved "Posted" row came back from the
// API as "Posted" and was then rewritten to "For Order Creation" client-side.
// The database was never wrong; the client discarded the answer.
function mapItem(inf: any): ClosedInfluencer {
  const fromApi = inf.closedStatus as ClosedColumn | undefined

  if (!fromApi || !VALID_COLUMNS.includes(fromApi)) {
    // Loud, because it means the API contract broke. Silently substituting a
    // default here is exactly what hid the original bug.
    console.error(
      `[useClosedData] API returned an invalid closedStatus (${JSON.stringify(fromApi)}) ` +
        `for brandInfluencer ${inf?.id}. Rendering it as-is rather than guessing a stage.`
    )
  }

  return {
    ...inf,
    closedStatus: fromApi,
    ...inferContentStatuses(inf),
  } as ClosedInfluencer
}

// ─── Hook ─────────────────────────────────────────────────────────────────────
/**
 * Fetch and shape a brand's Post Tracker rows — the exact value cached under
 * `/api/brand/{brandId}/closed`. Exported for lib/dashboard-prefetch, so the
 * prefetch stores the shaped rows rather than the raw response.
 */
export async function fetchClosedRows(brandId: string): Promise<ClosedInfluencer[]> {
  const res = await fetch(`/api/brand/${brandId}/closed`)
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    // The status is included so isTransientError (lib/user-facing-error) can
    // recognise a 503 from databaseCapacityResponse() and schedule a retry.
    // This text is for logs and that classification only — useCachedFetch
    // replaces it with a user-facing sentence before anything renders it.
    throw new Error(`[${res.status}] ${err.error || "Fetch failed"}`)
  }
  const json = await res.json()
  return (json.data || []).map(mapItem)
}

export function useClosedData(brandId?: string): UseClosedDataReturn {
  // Shared cache key — the tracker re-renders from cache on return visits and
  // revalidates in the background. Keying by brandId also removes the
  // stale-response race the manual ref-tracking used to guard against.
  const cacheKey = brandId ? `/api/brand/${brandId}/closed` : null

  const pendingRef  = useRef(0)
  // Mirrored into state so the board can show a saving indicator while a write
  // is actually in flight (a ref alone never triggers a render).
  const [pendingWrites, setPendingWrites] = useState(0)
  // Whether the write that finished most recently failed. Read by the shared
  // SaveStatusPill so a failed save shows nothing instead of "Saved" — the
  // failure itself is still reported by the page's own notification.
  const [saveFailed, setSaveFailed] = useState(false)
  // What the shared SaveStatusPill says while a write is out. Null takes the
  // standard "Saving changes…"; a stage/status move names itself "Updating…"
  // so the wording matches the operation, as it does on every other screen.
  const [saveMessage, setSaveMessage] = useState<string | null>(null)

  // Bracketing the write bumps the cache's write generation, so a revalidation
  // that started before this mutation cannot overwrite the newer state when it
  // resolves. Both edges are marked — a rollback is also newer than that
  // in-flight response.
  const beginWrite = useCallback((message?: string) => {
    // Only the first write of a batch names it — a later one joining the same
    // in-flight window must not relabel what is already on screen.
    if (pendingRef.current === 0) setSaveMessage(message ?? null)
    pendingRef.current += 1
    setPendingWrites((n) => n + 1)
    setSaveFailed(false)
    // Counted into inFlightCount() so the background prefetch yields while a
    // save is in flight. These PATCHes do not go through the cache, so without
    // this the prefetch saw an idle app and took one of the three pooled
    // connections mid-write.
    // Also opens a per-key write window, so the board's freshness indicator
    // reports "Syncing…" for a SAVE and not only for a page load.
    beginExternalRequest()
    if (cacheKey) { markCacheWrite(cacheKey); beginKeyWrite(cacheKey) }
  }, [cacheKey])
  const endWrite = useCallback((succeeded = true) => {
    pendingRef.current = Math.max(0, pendingRef.current - 1)
    setPendingWrites((n) => Math.max(0, n - 1))
    if (!succeeded) setSaveFailed(true)
    endExternalRequest()
    // `succeeded` is what stops a failed save from stamping a fresh "updated"
    // time: the rollback writes to the cache too, and without this the
    // indicator would report a refresh that never happened.
    if (cacheKey) { markCacheWrite(cacheKey); endKeyWrite(cacheKey, succeeded) }
  }, [cacheKey])

  // ── Fetch ─────────────────────────────────────────────────────────────────
  const fetchClosed = useCallback(() => fetchClosedRows(brandId!), [brandId])

  const { data: cached, error, isLoading, hasGivenUp, refetch } = useCachedFetch<ClosedInfluencer[]>(
    cacheKey,
    fetchClosed
  )

  // The shared cache is the rendered state, so optimistic writers just write to
  // it — local edits stay visible everywhere and survive navigation.
  const data = cached ?? EMPTY_CLOSED

  const setDataCached = useCallback(
    (value: React.SetStateAction<ClosedInfluencer[]>) => {
      if (!cacheKey) return
      const prev = getCachedData<ClosedInfluencer[]>(cacheKey) ?? []
      const next = typeof value === "function"
        ? (value as (p: ClosedInfluencer[]) => ClosedInfluencer[])(prev)
        : value
      setCachedData(cacheKey, next)
    },
    [cacheKey]
  )

  // ── Update Column (optimistic, no spinner) ────────────────────────────────
  const updateColumn = useCallback(
    async (
      id: string,
      newColumn: ClosedColumn,
      options?: {
        resetWorkflow?: boolean
        /**
         * Skip marking the OTHER views stale after this row succeeds.
         *
         * A bulk move calls this once per row, and each call invalidated five
         * derived keys. The caller sets this and invalidates once at the end of
         * the run instead.
         */
        deferDerivedInvalidation?: boolean
        /**
         * Replaces BrandInfluencer.notes in the same PATCH — the move to Issues
         * requires a note, which lands in the influencer's profile notes.
         */
        notes?: string
      }
    ): Promise<UpdateColumnResult> => {
      if (!brandId) return { ok: false, error: "No workspace selected" }

      // Claim this row's newest write and open the write window BEFORE the
      // optimistic change — see the note in usePipelineData.updateStatus.
      const writeSeq = cacheKey ? beginRowWrite(cacheKey, id) : 0
      beginWrite("Updating…")

      // Only THIS row is remembered for rollback. Restoring a whole-list
      // snapshot also reverted every other card moved since this call started,
      // so one failed move undid its neighbours' successful ones.
      let previous: ClosedInfluencer | undefined

      setDataCached((prev) => {
        previous = prev.find((item) => item.id === id)
        return prev.map((item) =>
          item.id === id
            // Leaving Posted clears "completed", mirroring the PATCH route.
            ? {
                ...applyColumnChange(item, newColumn),
                completed: newColumn === "Posted" ? item.completed : false,
                ...(options?.notes !== undefined && { notes: options.notes }),
              }
            : item
        )
      })

      // Flipped by `rollback`, which every failure path calls and no success
      // path does. `endWrite(writeOk)` then keeps the previous "updated" time
      // on a failed save instead of stamping a refresh that did not happen.
      let writeOk = true
      const rollback = () => {
        writeOk = false
        // A later change to this row has already been applied, so this
        // snapshot is out of date: restoring it would undo the newer value.
        // See beginRowWrite in lib/data-cache.
        if (cacheKey && !isLatestRowWrite(cacheKey, id, writeSeq)) return
        if (!previous) return
        setDataCached((prev) => prev.map((item) => (item.id === id ? previous! : item)))
      }


      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({
            closedStatus: newColumn,
            ...(options?.resetWorkflow ? { resetWorkflow: true } : {}),
            ...(options?.notes !== undefined ? { notes: options.notes } : {}),
          }),
        })

        if (!res.ok) {
          // Roll the optimistic change back — the persisted stage is the truth.
          rollback()
          const body = await res.json().catch(() => ({}))
          return {
            ok: false,
            // A 409 also covers "Posted needs proof of a post"
            // (body.needsPostEvidence) when moving TO Posted — that's a
            // distinct, recoverable failure, not the row already being
            // Posted. Only body.terminalState means the row is terminal.
            terminal: Boolean(body.terminalState),
            forbidden: res.status === 403,
            error: mutationErrorMessage(res, body, "Failed to move"),
          }
        }

        // ✅ This tracker's own entry is already correct from the optimistic
        // update; every other view of these rows (Pipeline, Influencer List,
        // Brand Partners, Analytics) is now stale and refreshes on next open.
        if (!options?.deferDerivedInvalidation) {
          invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        }
        return { ok: true }
      } catch {
        rollback()
        return { ok: false, error: "Network error" }
      } finally {
        endWrite(writeOk)
      }
    },
    [brandId, cacheKey, setDataCached, beginWrite, endWrite]
  )

  // ── Mark Completed (optimistic) ───────────────────────────────────────────
  // Same write pattern as updatePaidCollab below.
  const markCompleted = useCallback(
    async (id: string, completed: boolean, reason?: string): Promise<UpdateColumnResult> => {
      if (!brandId) return { ok: false, error: "No workspace selected" }

      const writeSeq = cacheKey ? beginRowWrite(cacheKey, id) : 0
      beginWrite()

      let previous: ClosedInfluencer | undefined
      setDataCached((prev) => {
        previous = prev.find((item) => item.id === id)
        return prev.map((item) => (item.id !== id ? item : { ...item, completed }))
      })

      let writeOk = true
      const rollback = () => {
        writeOk = false
        if (cacheKey && !isLatestRowWrite(cacheKey, id, writeSeq)) return
        if (!previous) return
        setDataCached((prev) => prev.map((item) => (item.id === id ? previous! : item)))
      }

      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify(reason ? { completed, completedReason: reason } : { completed }),
        })
        if (!res.ok) {
          rollback()
          const body = await res.json().catch(() => ({}))
          return {
            ok: false,
            reasonRequired: body?.reasonRequired === true,
            error: mutationErrorMessage(res, body, "Failed to mark as completed"),
          }
        }
        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        return { ok: true }
      } catch {
        rollback()
        return { ok: false, error: "Network error" }
      } finally {
        endWrite(writeOk)
      }
    },
    [brandId, cacheKey, setDataCached, beginWrite, endWrite]
  )

  // ── Update Paid Collab (optimistic) ───────────────────────────────────────
  const updatePaidCollab = useCallback(
    async (id: string, paidCollabData: PaidCollabData, agreedRate?: number | null): Promise<boolean> => {
      if (!brandId) return false

      // Claim this row's newest write and open the write window BEFORE the
      // optimistic change — see the note in usePipelineData.updateStatus.
      const writeSeq = cacheKey ? beginRowWrite(cacheKey, id) : 0
      beginWrite()

      // Per-row rollback — see updateColumn.
      let previous: ClosedInfluencer | undefined

      setDataCached((prev) => {
        previous = prev.find((item) => item.id === id)
        return prev.map((item) =>
          item.id !== id ? item : {
            ...item,
            paidCollabData,
            ...inferContentStatuses({ paidCollabData }),
            ...(agreedRate !== undefined ? { agreedRate: agreedRate && agreedRate > 0 ? agreedRate : null } : {}),
          }
        )
      })

      // Flipped by `rollback`, which every failure path calls and no success
      // path does. `endWrite(writeOk)` then keeps the previous "updated" time
      // on a failed save instead of stamping a refresh that did not happen.
      let writeOk = true
      const rollback = () => {
        writeOk = false
        // A later change to this row has already been applied, so this
        // snapshot is out of date: restoring it would undo the newer value.
        // See beginRowWrite in lib/data-cache.
        if (cacheKey && !isLatestRowWrite(cacheKey, id, writeSeq)) return
        if (!previous) return
        setDataCached((prev) => prev.map((item) => (item.id === id ? previous! : item)))
      }

      // Bracketed like updateColumn. Without it this write never bumped the
      // cache's write generation, so a background revalidation that started
      // before it could resolve afterwards and put the old value back — and the
      // saving indicator never showed for it either.
      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({ paidCollabData, ...(agreedRate !== undefined ? { agreedRate } : {}) }),
        })

        if (!res.ok) {
          rollback()
          return false
        }

        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        return true
      } catch {
        rollback()
        return false
      } finally {
        endWrite(writeOk)
      }
    },
    [brandId, cacheKey, setDataCached, beginWrite, endWrite]
  )

  // ── Update Campaign Type (optimistic) ─────────────────────────────────────
  const updateCampaignType = useCallback(
    async (id: string, campaignType: string): Promise<boolean> => {
      if (!brandId) return false

      // Claim this row's newest write and open the write window BEFORE the
      // optimistic change — see the note in usePipelineData.updateStatus.
      const writeSeq = cacheKey ? beginRowWrite(cacheKey, id) : 0
      beginWrite()

      // Per-row rollback — see updateColumn.
      let previous: ClosedInfluencer | undefined

      setDataCached((prev) => {
        previous = prev.find((item) => item.id === id)
        return prev.map((item) =>
          item.id !== id ? item : { ...item, campaignType }
        )
      })

      // Flipped by `rollback`, which every failure path calls and no success
      // path does. `endWrite(writeOk)` then keeps the previous "updated" time
      // on a failed save instead of stamping a refresh that did not happen.
      let writeOk = true
      const rollback = () => {
        writeOk = false
        // A later change to this row has already been applied, so this
        // snapshot is out of date: restoring it would undo the newer value.
        // See beginRowWrite in lib/data-cache.
        if (cacheKey && !isLatestRowWrite(cacheKey, id, writeSeq)) return
        if (!previous) return
        setDataCached((prev) => prev.map((item) => (item.id === id ? previous! : item)))
      }

      // Bracketed like updateColumn. Without it this write never bumped the
      // cache's write generation, so a background revalidation that started
      // before it could resolve afterwards and put the old value back — and the
      // saving indicator never showed for it either.
      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({ campaignType }),
        })

        if (!res.ok) {
          rollback()
          return false
        }

        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        return true
      } catch {
        rollback()
        return false
      } finally {
        endWrite(writeOk)
      }
    },
    [brandId, cacheKey, setDataCached, beginWrite, endWrite]
  )

  // ── Edit deal (optimistic) ────────────────────────────────────────────────
  // The only place the post count changes. The deliverables are rebuilt the
  // same way the route does (lib/deal-posts), and a card in Posted whose posts
  // are now all in moves to Completed, as the route does.
  const updateDeal = useCallback(
    async (id: string, deal: DealInput): Promise<boolean> => {
      if (!brandId) return false
      const writeSeq = cacheKey ? beginRowWrite(cacheKey, id) : 0
      beginWrite()
      let previous: ClosedInfluencer | undefined
      setDataCached((prev) => {
        previous = prev.find((item) => item.id === id)
        return prev.map((item) => {
          if (item.id !== id) return item
          const deliverables = deliverablesForDeal(item.paidCollabData?.deliverables, deal, item.postUrl)
          const paidCollabData = { ...(item.paidCollabData ?? {}), deliverables } as PaidCollabData
          const ugc = isUgcOnly(item.campaignType) || isUgcDeal(item.campaignType)
          const nowComplete = postsProgress(paidCollabData, item.postUrl, ugc, item.driveLink).complete
          const wasComplete = postsProgress(item.paidCollabData, item.postUrl, ugc, item.driveLink).complete
          return {
            ...item,
            deal: { ...deal, confirmed: true },
            paidCollabData,
            completed: item.completed || (item.closedStatus === "Posted" && nowComplete && !wasComplete),
          }
        })
      })
      let writeOk = true
      const rollback = () => {
        writeOk = false
        if (cacheKey && !isLatestRowWrite(cacheKey, id, writeSeq)) return
        if (!previous) return
        setDataCached((prev) => prev.map((item) => (item.id === id ? previous! : item)))
      }
      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({ deal }),
        })
        if (!res.ok) {
          rollback()
          return false
        }
        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        return true
      } catch {
        rollback()
        return false
      } finally {
        endWrite(writeOk)
      }
    },
    [brandId, cacheKey, setDataCached, beginWrite, endWrite]
  )

  // ── Usage rights (optimistic) ─────────────────────────────────────────────
  // The deal's Yes / No; per-post overrides are dropped, as the route does.
  const updateUsageRights = useCallback(
    async (id: string, patch: UsageRightsPatch): Promise<boolean> => {
      if (!brandId) return false
      const writeSeq = cacheKey ? beginRowWrite(cacheKey, id) : 0
      beginWrite()
      let previous: ClosedInfluencer | undefined
      setDataCached((prev) => {
        previous = prev.find((item) => item.id === id)
        return prev.map((item) => {
          if (item.id !== id) return item
          if (!patch.usageRights) return { ...item, ...patch }
          const deliverables = item.paidCollabData?.deliverables && withoutPostUsageRights(item.paidCollabData.deliverables)
          return {
            ...item,
            ...patch,
            ...(deliverables ? { paidCollabData: { ...item.paidCollabData, deliverables } as PaidCollabData } : {}),
          }
        })
      })
      let writeOk = true
      const rollback = () => {
        writeOk = false
        if (cacheKey && !isLatestRowWrite(cacheKey, id, writeSeq)) return
        if (!previous) return
        setDataCached((prev) => prev.map((item) => (item.id === id ? previous! : item)))
      }
      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify(patch),
        })
        if (!res.ok) { rollback(); return false }
        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        return true
      } catch {
        rollback()
        return false
      } finally {
        endWrite(writeOk)
      }
    },
    [brandId, cacheKey, setDataCached, beginWrite, endWrite]
  )

  // ── Add Paid later (INS-044) ──────────────────────────────────────────────
  // Not optimistic: the server checks the type and logs History, and the
  // Payment tab only appears once it has said yes.
  const addPaid = useCallback(
    async (id: string, agreedRate: number, currency: string): Promise<{ ok: boolean; error?: string }> => {
      if (!brandId) return { ok: false }
      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({ addPaid: { agreedRate, currency } }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          return { ok: false, error: typeof body?.error === "string" ? body.error : undefined }
        }
        setDataCached((prev) => prev.map((item) =>
          item.id === id && item.collab
            ? { ...item, collab: { ...item.collab, paid: true }, agreedRate, currency }
            : item))
        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        return { ok: true }
      } catch {
        return { ok: false }
      }
    },
    [brandId, setDataCached]
  )

  // ── Add Affiliate later (INS-045) ─────────────────────────────────────────
  // Not optimistic: the server checks the type and logs History.
  const addAffiliate = useCallback(
    async (id: string, input: AddAffiliateInput): Promise<{ ok: boolean; error?: string }> => {
      if (!brandId) return { ok: false }
      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({ addAffiliate: input }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          return { ok: false, error: typeof body?.error === "string" ? body.error : undefined }
        }
        setDataCached((prev) => prev.map((item) =>
          item.id === id && item.collab
            ? {
                ...item,
                collab: { ...item.collab, affiliate: primaryMethod(input.affiliateSetup), affiliateSetup: input.affiliateSetup },
                ...(input.commissionFixed != null ? { commissionFixed: input.commissionFixed } : {}),
                ...(input.commissionRate != null ? { commissionRate: input.commissionRate, commissionFixed: null } : {}),
              }
            : item))
        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        return { ok: true }
      } catch {
        return { ok: false }
      }
    },
    [brandId, setDataCached]
  )

  // ── Ad codes (INS-046), optimistic ───────────────────────────────────────
  const updateAdCodes = useCallback(
    async (id: string, adCodes: AdCode[]): Promise<boolean> => {
      if (!brandId) return false
      let previous: ClosedInfluencer | undefined
      setDataCached((prev) => {
        previous = prev.find((item) => item.id === id)
        return prev.map((item) => (item.id === id ? { ...item, adCodes } : item))
      })
      const rollback = () => { if (previous) setDataCached((prev) => prev.map((item) => (item.id === id ? previous! : item))) }
      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({ adCodes }),
        })
        if (!res.ok) { rollback(); return false }
        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        return true
      } catch {
        rollback()
        return false
      }
    },
    [brandId, setDataCached]
  )

  // ── Update Post URL (optimistic) ──────────────────────────────────────────
  // Evidence that a post exists — the Posted stage requires it for manual moves.
  const updatePostUrl = useCallback(
    async (id: string, postUrl: string): Promise<boolean> => {
      if (!brandId) return false

      const trimmed = postUrl.trim()
      // Claim this row's newest write and open the write window BEFORE the
      // optimistic change — see the note in usePipelineData.updateStatus.
      const writeSeq = cacheKey ? beginRowWrite(cacheKey, id) : 0
      beginWrite()

      // Per-row rollback — see updateColumn.
      let previous: ClosedInfluencer | undefined

      setDataCached((prev) => {
        previous = prev.find((item) => item.id === id)
        return prev.map((item) =>
          item.id !== id ? item : { ...item, postUrl: trimmed || null }
        )
      })

      // Flipped by `rollback`, which every failure path calls and no success
      // path does. `endWrite(writeOk)` then keeps the previous "updated" time
      // on a failed save instead of stamping a refresh that did not happen.
      let writeOk = true
      const rollback = () => {
        writeOk = false
        // A later change to this row has already been applied, so this
        // snapshot is out of date: restoring it would undo the newer value.
        // See beginRowWrite in lib/data-cache.
        if (cacheKey && !isLatestRowWrite(cacheKey, id, writeSeq)) return
        if (!previous) return
        setDataCached((prev) => prev.map((item) => (item.id === id ? previous! : item)))
      }

      // Bracketed like updateColumn. Without it this write never bumped the
      // cache's write generation, so a background revalidation that started
      // before it could resolve afterwards and put the old value back — and the
      // saving indicator never showed for it either.
      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({ postUrl: trimmed }),
        })

        if (!res.ok) {
          rollback()
          return false
        }

        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        return true
      } catch {
        rollback()
        return false
      } finally {
        endWrite(writeOk)
      }
    },
    [brandId, cacheKey, setDataCached, beginWrite, endWrite]
  )

  // ── Update Order Details (optimistic) ─────────────────────────────────────
  // Everything the Post Tracker's "Order" tab Save button covers except
  // stage — that stays on updateColumn, the same path the Stage dropdown
  // uses, so the two never disagree about what stage this influencer is in.
  const updateOrderDetails = useCallback(
    async (id: string, fields: OrderDetailsFields): Promise<boolean> => {
      if (!brandId) return false

      // Claim this row's newest write and open the write window BEFORE the
      // optimistic change — see the note in usePipelineData.updateStatus.
      const writeSeq = cacheKey ? beginRowWrite(cacheKey, id) : 0
      beginWrite()

      // Per-row rollback, matching every other mutation in this hook. This one
      // kept a WHOLE-LIST snapshot and restored it on failure, which also
      // reverted any other row written while this request was in flight — a
      // bulk stage move running in the background, for instance.
      let previous: ClosedInfluencer | undefined

      setDataCached((prev) => {
        previous = prev.find((item) => item.id === id)
        return prev.map((item) => {
          if (item.id !== id) return item
          return {
            ...item,
            ...(fields.trackingNumber !== undefined && { trackingNumber: fields.trackingNumber || null }),
            ...(fields.shippedAt !== undefined && { shippedAt: fields.shippedAt || null }),
            ...(fields.deliveredAt !== undefined && { deliveredAt: fields.deliveredAt || null }),
            ...(fields.deadline !== undefined && { deadline: fields.deadline || null }),
            ...(fields.currency !== undefined && { currency: fields.currency || null }),
            ...(fields.deliverables !== undefined && { deliverables: fields.deliverables || null }),
            ...(fields.notes !== undefined && { notes: fields.notes || "" }),
            ...((fields.note !== undefined || fields.products !== undefined) && {
              productDetails: withOrderProducts(item.productDetails, fields),
            }),
          }
        })
      })

      // Flipped by `rollback`, which every failure path calls and no success
      // path does. `endWrite(writeOk)` then keeps the previous "updated" time
      // on a failed save instead of stamping a refresh that did not happen.
      let writeOk = true
      const rollback = () => {
        writeOk = false
        // A later change to this row has already been applied, so this
        // snapshot is out of date: restoring it would undo the newer value.
        // See beginRowWrite in lib/data-cache.
        if (cacheKey && !isLatestRowWrite(cacheKey, id, writeSeq)) return
        if (!previous) return
        setDataCached((prev) => prev.map((item) => (item.id === id ? previous! : item)))
      }

      // Bracketed like updateColumn. Without it this write never bumped the
      // cache's write generation, so a background revalidation that started
      // before it could resolve afterwards and put the old value back — and the
      // saving indicator never showed for it either.
      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify(fields),
        })

        if (!res.ok) {
          rollback()
          return false
        }

        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        return true
      } catch {
        rollback()
        return false
      } finally {
        endWrite(writeOk)
      }
    },
    [brandId, cacheKey, setDataCached, beginWrite, endWrite]
  )

  // ── Update Post Details (optimistic) ──────────────────────────────────────
  // Everything the Post Tracker's "Post" tab Save button covers, including —
  // when the caller asks for it — the move to Posted. Bundled into the one
  // PATCH request applyColumnChange's "Posted" case would otherwise need a
  // second call for, so a Save can never persist the fields but silently skip
  // the status flip (or vice versa) because the second request happened to
  // fail on its own.
  const updatePostDetails = useCallback(
    async (
      id: string,
      fields: PostDetailsFields,
      options?: { markPosted?: boolean }
    ): Promise<UpdateColumnResult> => {
      if (!brandId) return { ok: false, error: "No workspace selected" }

      // Claim this row's newest write and open the write window BEFORE the
      // optimistic change — see the note in usePipelineData.updateStatus.
      const writeSeq = cacheKey ? beginRowWrite(cacheKey, id) : 0
      beginWrite(options?.markPosted ? "Updating…" : undefined)

      // Per-row rollback — see updateColumn.
      let previous: ClosedInfluencer | undefined

      setDataCached((prev) => {
        previous = prev.find((item) => item.id === id)
        return prev.map((item) => {
          if (item.id !== id) return item
          const withFields: ClosedInfluencer = {
            ...item,
            ...(fields.postUrl !== undefined && { postUrl: fields.postUrl.trim() || null }),
            ...(fields.postedAt !== undefined && { postedAt: fields.postedAt || null }),
            // parseMetricInput matches the server's own parsing exactly (see
            // lib/post-tracker-status.ts) — "10K"/"1.5M"/"25%" shorthand and a
            // guaranteed finite whole number, so the optimistic render never
            // shows a raw NaN before the server round-trip resolves.
            ...(fields.likes !== undefined && { likesCount: parseMetricInput(fields.likes) }),
            ...(fields.comments !== undefined && { commentsCount: parseMetricInput(fields.comments) }),
            ...(fields.engagement !== undefined && { engagementCount: parseMetricInput(fields.engagement) }),
            ...(fields.views !== undefined && { viewsCount: parseMetricInput(fields.views) }),
            ...(fields.usageRights !== undefined && { usageRights: fields.usageRights || null }),
            ...(fields.driveLink !== undefined && { driveLink: fields.driveLink.trim() || null }),
            ...(fields.internalRating !== undefined && {
              internalRating: fields.internalRating === "" ? null : Number(fields.internalRating),
            }),
          }
          const withDeliverables =
            fields.paidCollabData !== undefined
              ? { paidCollabData: fields.paidCollabData, ...inferContentStatuses({ paidCollabData: fields.paidCollabData }) }
              : fields.scriptStatus !== undefined || fields.contentStatus !== undefined
              ? (() => {
                  const existing = withFields.paidCollabData?.deliverables ?? []
                  const nextDeliverables: CollabDeliverable[] = existing.length
                    ? existing.map((d) => ({
                        ...d,
                        ...(fields.scriptStatus !== undefined && { scriptStatus: fields.scriptStatus }),
                        ...(fields.contentStatus !== undefined && { contentStatus: fields.contentStatus }),
                      }))
                    : [
                        {
                          id: 1,
                          name: "",
                          scriptStatus: fields.scriptStatus ?? "pending",
                          scriptLink: "",
                          scriptRevs: [],
                          contentStatus: fields.contentStatus ?? "pending",
                          contentLink: "",
                          contentRevs: [],
                        },
                      ]
                  const paidCollabData: PaidCollabData = {
                    ...(withFields.paidCollabData ?? ({} as PaidCollabData)),
                    deliverables: nextDeliverables,
                  }
                  return { paidCollabData, ...inferContentStatuses({ paidCollabData }) }
                })()
              : {}
          const merged = { ...withFields, ...withDeliverables }
          if (merged.needsReview && contentReviewed(merged.paidCollabData)) merged.needsReview = false
          return options?.markPosted ? applyColumnChange(merged, "Posted") : merged
        })
      })

      // Flipped by `rollback`, which every failure path calls and no success
      // path does. `endWrite(writeOk)` then keeps the previous "updated" time
      // on a failed save instead of stamping a refresh that did not happen.
      let writeOk = true
      const rollback = () => {
        writeOk = false
        // A later change to this row has already been applied, so this
        // snapshot is out of date: restoring it would undo the newer value.
        // See beginRowWrite in lib/data-cache.
        if (cacheKey && !isLatestRowWrite(cacheKey, id, writeSeq)) return
        if (!previous) return
        setDataCached((prev) => prev.map((item) => (item.id === id ? previous! : item)))
      }

      try {
        const res = await rowFetch(id, `/api/brand/${brandId}/closed/${id}`, {
          method:  "PATCH",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({
            ...fields,
            ...(options?.markPosted ? { closedStatus: "Posted" } : {}),
          }),
        })

        if (!res.ok) {
          rollback()
          const body = await res.json().catch(() => ({}))
          return {
            // A 409 also covers "Posted needs proof of a post"
            // (body.needsPostEvidence) — that is a distinct, non-terminal
            // failure the caller can recover from by supplying a Post URL, not
            // the row already being Posted. Only body.terminalState means that.
            ok: false,
            terminal: Boolean(body.terminalState),
            forbidden: res.status === 403,
            error: mutationErrorMessage(res, body, "Failed to save post details"),
          }
        }

        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId!)])
        return { ok: true }
      } catch {
        rollback()
        return { ok: false, error: "Network error" }
      } finally {
        endWrite(writeOk)
      }
    },
    [brandId, cacheKey, setDataCached, beginWrite, endWrite]
  )

  const refreshPostMetrics = useCallback(
    async (id: string): Promise<PostMetricsResult> => {
      const none = { likes: null, comments: null, views: null }
      if (!brandId) return { ok: false, ...none, error: "No workspace selected" }
      try {
        const res = await fetch("/api/post-tracker/metrics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ brandId, biId: id }),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok || !body.ok) {
          return { ok: false, ...none, error: body.error || body.reason || "Could not fetch post metrics" }
        }
        const result: PostMetricsResult = {
          ok: true,
          likes: body.likes ?? null,
          comments: body.comments ?? null,
          views: body.views ?? null,
          deliverables: Array.isArray(body.deliverables) ? body.deliverables : [],
        }
        const perDeliverable = new Map((result.deliverables ?? []).map((m) => [m.index, m]))
        setDataCached((prev) =>
          prev.map((item) => {
            if (item.id !== id) return item
            // Mirror the server's per-deliverable write into the cached row.
            const deliverables = item.paidCollabData?.deliverables
            const nextPaid = perDeliverable.size && item.paidCollabData && Array.isArray(deliverables)
              ? {
                  ...item.paidCollabData,
                  deliverables: deliverables.map((d, i) => {
                    const m = perDeliverable.get(i)
                    return m
                      ? {
                          ...d,
                          ...(m.likes != null && { likes: m.likes }),
                          ...(m.comments != null && { comments: m.comments }),
                          ...(m.views != null && { views: m.views }),
                        }
                      : d
                  }),
                }
              : item.paidCollabData
            return {
              ...item,
              ...(result.likes != null && { likesCount: result.likes }),
              ...(result.comments != null && { commentsCount: result.comments }),
              ...(result.views != null && { viewsCount: result.views }),
              paidCollabData: nextPaid,
            }
          })
        )
        // Analytics reads these metrics — mark it (and the other views) stale.
        invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId)])
        return result
      } catch {
        return { ok: false, ...none, error: "Network error" }
      }
    },
    [brandId, setDataCached]
  )

  return {
    data,
    isLoading: Boolean(brandId) && isLoading,
    error,
    hasGivenUp,
    updateColumn,
    updatePaidCollab,
    markCompleted,
    updateCampaignType,
    updateDeal,
    updateUsageRights,
    addAffiliate,
    addPaid,
    updateAdCodes,
    updatePostUrl,
    updateOrderDetails,
    updatePostDetails,
    refreshPostMetrics,
    isSaving: pendingWrites > 0,
    saveFailed,
    saveMessage,
    // Skipped while a write is in flight: its response would predate the
    // mutation, which is what pendingRef is here to prevent.
    refetch: () => { if (pendingRef.current === 0) void refetch() }, // background sync, no spinner
  }
}