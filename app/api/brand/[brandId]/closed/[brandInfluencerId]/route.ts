// app/api/brand/[brandId]/closed/[brandInfluencerId]/route.ts

import { affiliateSetupSummary, parseAffiliateSetup, primaryMethod } from "@/lib/affiliate-setup"
import { formatMoney, isCurrencyCode } from "@/lib/currencies"
import { parseAdCodes, readAdCodes } from "@/lib/ads-setup"
import {
  collabLabel, collabOf, collabTypeOf, isCollabType, isUsageRightsPeriod, LEGACY_COLLAB, parseCollab, usageRightsLabel, usageRightsPeriodLabel,
} from "@/lib/collab-types"
import { NextRequest, NextResponse, after } from "next/server"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { prisma, timeStep } from "@/lib/prisma"
import { hasBrandCapability } from "@/lib/permissions"
import { mapClosedToPipelineFields, parseMetricInput, isClosedColumn, type ClosedColumn } from "@/lib/post-tracker-status"
import { getDeliverables, isUgcOnly, contentReviewed, withoutPostUsageRights } from "@/lib/deliverables"
import { orderProductsOf, type OrderProduct } from "@/lib/pipeline-transitions"
import { postKey } from "@/lib/post-tracker/apply"
import { deliveredClockStart } from "@/lib/post-tracker/auto-no-post"
import { updateNoPostMarkers } from "@/lib/post-tracker/no-post"
import { dealNeedsPosts, dealSummary, deliverablesForDeal, parseDeal, readDeal, type Deal } from "@/lib/deal-posts"
import { logActivity, logApprovalChanges } from "@/lib/activity-log"
import { ALL_POSTS_DELIVERED_SOURCE, completionBlockedMessage, postsProgress } from "@/lib/post-tracker/completion"
import { notifyContentApproved, notifyPostLanded } from "@/lib/post-tracker/notify"
import { logStageMove, postTrackerStageLabel } from "@/lib/stage-history"
import { handleRightsRemoved, rightsWereRemoved } from "@/lib/post-tracker/rights-removed"

// ✅ Safe JSON parse
function safeParse(value: string | null) {
  if (!value) return {}
  try {
    return JSON.parse(value)
  } catch {
    // Legacy plain-text product details predate this column being used as a
    // JSON store (closedStatus/paidCollab/campaignType/note all live here
    // now) — rescue the original text into the new structure instead of
    // silently discarding it the next time anything else on this row saves.
    return { note: value }
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ brandId: string; brandInfluencerId: string }> }
) {
  try {
    const session = await getServerSession(authOptions)

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { brandId, brandInfluencerId } = await params

    // ✅ Auth check
    const brand = await prisma.brand.findFirst({
      where: {
        id: brandId,
        OR: [
          { owner_id: session.user.id },
          { members: { some: { user_id: session.user.id } } },
        ],
      },
      select: { id: true },
    })

    if (!brand) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    if (!(await hasBrandCapability(brandId, session.user.id, "approveInfluencers"))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const body = await req.json()
    const {
      closedStatus, paidCollabData, campaignType, postUrl, resetWorkflow,
      notes, // BrandInfluencer.notes — unrelated to `note` (singular) below
      // Order tab fields — note/trackingNumber live inside the product_details
      // JSON blob (alongside closedStatus/paidCollab/campaignType above);
      // the rest are their own BrandInfluencer columns.
      note, trackingNumber, shippedAt, deliveredAt, deadline, currency, deliverables,
      // Post tab fields — each has its own BrandInfluencer column, same as the
      // Order tab fields above. postedAt/likes/comments/engagement/
      // internalRating were previously typed into the drawer's local state but
      // never sent to this route at all — only postUrl was.
      postedAt, likes, comments, engagement, views, internalRating,
      // scriptStatus/contentStatus are NOT their own columns — they are the
      // aggregate `inferContentStatuses` in useClosedData.ts computes from
      // paidCollabData.deliverables[].{scriptStatus,contentStatus}. Setting
      // one from the Post tab is handled as a bulk-set across every existing
      // deliverable (or a single placeholder one if there are none yet) —
      // see the dedicated block below, not a new column.
      scriptStatus, contentStatus,
      // "Mark as completed" on a Posted row — stored as product_details.completed.
      completed,
      // Owner/manager override: mark Completed with fewer posts than owed,
      // with a reason (INS-037).
      completedReason,
      // "Edit deal": platforms + posts required by format (INS-036).
      deal,
      // Tick Affiliate later, any stage (INS-045).
      addAffiliate,
      // Tick Paid later, e.g. the brand pays for usage rights (INS-044).
      addPaid,
      // Ad codes with how long they're valid (INS-046).
      adCodes,
      // Usage rights "For how long?" (INS-040).
      usageRightsPeriod,
      // No-deliverable case only.
      usageRights, driveLink,
      agreedRate, // null clears
      products,
    } = body

    let cleanProducts: OrderProduct[] | undefined
    if (products !== undefined) {
      if (!Array.isArray(products)) {
        return NextResponse.json({ error: "Invalid products" }, { status: 400 })
      }
      cleanProducts = orderProductsOf({ products }).filter(p => p.name.trim() || p.unitCost != null)
      if (products.some((p: { unitCost?: unknown }) => p?.unitCost != null && p.unitCost !== "" && !(Number(p.unitCost) >= 0))) {
        return NextResponse.json({ error: "Product cost must be a positive number" }, { status: 400 })
      }
    }

    if (agreedRate !== undefined && agreedRate !== null && !(typeof agreedRate === "number" && Number.isFinite(agreedRate) && agreedRate >= 0)) {
      return NextResponse.json({ error: "Agreed rate must be a positive number" }, { status: 400 })
    }

    if (usageRights !== undefined && !["", "granted", "pending", "not_granted"].includes(usageRights)) {
      return NextResponse.json({ error: "Invalid usageRights" }, { status: 400 })
    }
    if (usageRightsPeriod !== undefined && !isUsageRightsPeriod(usageRightsPeriod)) {
      return NextResponse.json({ error: "Invalid usageRightsPeriod" }, { status: 400 })
    }
    if (driveLink !== undefined && typeof driveLink !== "string") {
      return NextResponse.json({ error: "Invalid driveLink" }, { status: 400 })
    }

    if (completed !== undefined && typeof completed !== "boolean") {
      return NextResponse.json({ error: "Invalid completed" }, { status: 400 })
    }

    // ✅ Validate closedStatus against the canonical list (post-tracker-status.ts),
    // not a copy kept here — a column added there is accepted here immediately.
    if (closedStatus && !isClosedColumn(closedStatus)) {
      return NextResponse.json(
        { error: "Invalid closedStatus" },
        { status: 400 }
      )
    }

    // ✅ Get current record
    // Scoped to the brand in the URL: the access check above proves membership
    // of THAT brand, so looking the row up by id alone would let a member of one
    // brand move another brand's row through the Post Tracker.
    const record = await prisma.brandInfluencer.findUnique({
      where: { id: brandInfluencerId, brand_id: brandId },
      // Only pull what mapClosedToPipelineFields / safeParse actually read —
      // this route fires on every drag-and-drop stage move, so avoid loading
      // the record's large @db.Text fields (notes, deliverables, etc.) here.
      select: {
        shipped_at: true,
        delivered_at: true,
        posted_at: true,
        product_details: true,
        // Read for the Posted evidence check below.
        post_url: true,
        // Read for the History entry's "from" column.
        stage: true,
        approval_status: true,
      },
    })

    if (!record) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    // ✅ Parse existing JSON safely
    const productDetails = safeParse(record.product_details)

    // "Edit deal" — validated before anything is written.
    let newDeal: Deal | undefined
    if (deal !== undefined) {
      const parsed = parseDeal(deal, dealNeedsPosts(collabTypeOf(productDetails)))
      if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
      newDeal = parsed.deal
    }
    // The column before this save, for History (Completed split out of Posted).
    const historyFrom = postTrackerStageLabel(productDetails.closedStatus, productDetails.completed, record.stage)

    // ── POSTED needs proof of a post ─────────────────────────────────────────
    // The UI already refuses this (handleMove and runBulkStageMove in
    // app/dashboard/post-tracker/page.tsx both require a Post URL or a detected
    // post), but the rule lived ONLY there. A direct PATCH — or any future
    // caller — could set Posted on a row with no post at all, which is the one
    // state the whole stage flow exists to prevent.
    //
    // Enforced here, at the single write path, on exactly the same two pieces of
    // evidence the client uses: a stored post_url, or a DetectedPost row. Moves
    // to Delivered and to every earlier stage are untouched — those need no post,
    // which is the point of Delivered.
    // A row with campaign deliverables still needs at least ONE post: a link on
    // any deliverable counts as evidence (the deliverables sent in this request
    // when present, otherwise the stored ones). It then sits in Posted at
    // "1/N deliverables" until the rest are linked.
    const deliverablesForCheck = getDeliverables(
      paidCollabData !== undefined ? paidCollabData : productDetails.paidCollab
    )
    const ugcOnly = isUgcOnly(collabTypeOf(productDetails))
    const singleDriveLink = String(driveLink !== undefined ? driveLink : productDetails.driveLink ?? "").trim()
    const hasDeliverableLink = deliverablesForCheck.some((d) =>
      Boolean((d.postUrl ?? "").trim()) || (ugcOnly && Boolean((d.driveLink ?? "").trim()))
    ) || (ugcOnly && Boolean(singleDriveLink))
    if (closedStatus === "Posted") {
      // A Post URL submitted in THIS same request (the Post tab's Save button
      // sends the URL and the Posted move together) is evidence too — `record`
      // was read before this request's body was merged in, so checking only
      // `record.post_url` would 409 a save that is itself supplying the very
      // URL the guard is asking for.
      const hasUrl = Boolean(record.post_url && record.post_url.trim()) ||
        Boolean(typeof postUrl === "string" && postUrl.trim()) ||
        hasDeliverableLink
      // Ship date only — see detectionWindowStart in lib/post-tracker-status.ts.
      const trackingSince = record.shipped_at ?? null
      const detected = hasUrl
        ? 0
        : await prisma.detectedPost.count({
            where: {
              brand_influencer_id: brandInfluencerId,
              brand_id: brandId,
              // Only posts published since tracking started (the In-Transit
              // date) count — same cutoff as lib/post-tracker/monitor.ts.
              ...(trackingSince ? { published_at: { gte: trackingSince } } : {}),
            },
          })
      if (!hasUrl && detected === 0) {
        return NextResponse.json(
          {
            error: ugcOnly
              ? "No content yet. Add a Drive link to the delivered content before moving to Posted."
              : "This influencer has no post yet. Add a Post URL, or let Automatic Post Detection find the post, before moving to Posted.",
            needsPostEvidence: true,
          },
          { status: 409 }
        )
      }
    }

    // ── POSTED is terminal ────────────────────────────────────────────────────
    // Once a row is Posted it stays Posted. Any move to another stage is
    // refused unless the caller explicitly asks to reset the workflow AND has
    // approval capability on the brand. This is enforced here, at the only
    // write path, so no client (drag, dropdown, bulk, drawer) can bypass it.
    const storedStatus = productDetails.closedStatus as ClosedColumn | undefined
    if (
      closedStatus !== undefined &&
      storedStatus === "Posted" &&
      closedStatus !== "Posted"
    ) {
      if (!resetWorkflow) {
        return NextResponse.json(
          {
            error:
              "This influencer has already Posted. Posted is a final stage — reset the workflow to move it back.",
            terminalState: true,
            currentStatus: "Posted",
          },
          { status: 409 }
        )
      }

      const canReset = await hasBrandCapability(brandId, session.user.id, "approveInfluencers")
      if (!canReset) {
        return NextResponse.json(
          {
            error: "Only a workspace owner or manager can reset a Posted workflow.",
            terminalState: true,
            currentStatus: "Posted",
          },
          { status: 403 }
        )
      }

      console.warn(
        `[closed PATCH] workflow RESET from Posted → ${closedStatus} ` +
          `for brandInfluencer ${brandInfluencerId} by user ${session.user.id}`
      )
    }

    // ✅ Merge JSON updates (no overwrite loss)
    if (closedStatus !== undefined) {
      // A move out of No post clears Late/Lost; a move into it starts the
      // 90-day clock from the delivery date (INS-015). Re-saving the same
      // column keeps them. Entering Delivered restarts the 10 days.
      updateNoPostMarkers(
        productDetails,
        closedStatus,
        deliveredClockStart(
          typeof deliveredAt === "string" && deliveredAt ? new Date(deliveredAt) : record.delivered_at,
          productDetails
        )
      )
      if (closedStatus === "Delivered") {
        if (productDetails.closedStatus !== "Delivered") {
          productDetails.deliveredSince = new Date().toISOString()
        }
      } else {
        delete productDetails.deliveredSince
      }
      productDetails.closedStatus = closedStatus
    }
    if (paidCollabData !== undefined) {
      productDetails.paidCollab = paidCollabData
    }
    // The deal is the one place the post count changes: its deliverables are
    // rebuilt from it, keeping every post already logged.
    let dealChange: { from: string; to: string } | null = null
    if (newDeal) {
      const prevDeal = readDeal(productDetails)
      const prevRequired = postsProgress(productDetails.paidCollab, record.post_url).required
      const paidCollab = (productDetails.paidCollab ?? {}) as Record<string, unknown>
      productDetails.paidCollab = {
        ...paidCollab,
        deliverables: deliverablesForDeal(paidCollab.deliverables, newDeal, typeof postUrl === "string" ? postUrl : record.post_url),
      }
      productDetails.deal = newDeal
      dealChange = {
        from: prevDeal?.confirmed ? dealSummary(prevDeal) : `${prevRequired} post${prevRequired === 1 ? "" : "s"} (not checked)`,
        to: dealSummary(newDeal),
      }
      if (dealChange.from === dealChange.to) dealChange = null
    }
    // The type is set on the Deal Agreed pop-up (INS-038); an old id sent here
    // is mapped to the new type + add-ons.
    if (campaignType !== undefined) {
      const current = collabOf(productDetails) ?? { type: "gifting" as const, paid: false, affiliate: null }
      const next = isCollabType(campaignType) ? parseCollab({ ...current, type: campaignType }) : LEGACY_COLLAB[String(campaignType)]
      if (!next) return NextResponse.json({ error: "Invalid campaignType" }, { status: 400 })
      productDetails.collab = next
      productDetails.campaignType = next.type
    }
    // Paid ticked after the deal (INS-044): needs the fee and its currency.
    let addonChange: { from: string; to: string } | null = null
    let paidFee: { agreed_rate: number; currency: string } | null = null
    if (addPaid !== undefined) {
      const fee = Number((addPaid as { agreedRate?: unknown })?.agreedRate)
      const cur = String((addPaid as { currency?: unknown })?.currency ?? "").toUpperCase()
      if (!Number.isFinite(fee) || fee <= 0) return NextResponse.json({ error: "Enter the fee to add Paid." }, { status: 400 })
      if (!isCurrencyCode(cur)) return NextResponse.json({ error: "Invalid currency" }, { status: 400 })
      const current = collabOf(productDetails)
      if (!current || current.type === "seeding") {
        return NextResponse.json({ error: "Paid can't be added to Seeding." }, { status: 400 })
      }
      if (current.paid) return NextResponse.json({ error: "This deal is already Paid." }, { status: 409 })
      const next = { ...current, paid: true }
      productDetails.collab = next
      paidFee = { agreed_rate: fee, currency: cur }
      addonChange = { from: collabLabel(current), to: `${collabLabel(next)} (${formatMoney(fee, cur)})` }
    }
    // Affiliate ticked after the deal (INS-045): methods per platform and an
    // optional commission (% or fixed per sale). Logged in History.
    let affiliateChange: { from: string; to: string } | null = null
    if (addAffiliate !== undefined) {
      const a = (addAffiliate ?? {}) as { affiliateSetup?: unknown; commissionRate?: unknown; commissionFixed?: unknown }
      const current = collabOf(productDetails)
      if (!current || current.type === "seeding") {
        return NextResponse.json({ error: "Affiliate can't be added to Seeding." }, { status: 400 })
      }
      if (current.affiliate) return NextResponse.json({ error: "This deal already has Affiliate." }, { status: 409 })
      const setup = parseAffiliateSetup(a.affiliateSetup) ?? {}
      const rate = a.commissionRate == null || a.commissionRate === "" ? null : Number(a.commissionRate)
      const fixed = a.commissionFixed == null || a.commissionFixed === "" ? null : Number(a.commissionFixed)
      if (rate !== null && (!Number.isFinite(rate) || rate < 0 || rate > 100)) {
        return NextResponse.json({ error: "Commission rate must be between 0 and 100" }, { status: 400 })
      }
      if (fixed !== null && (!Number.isFinite(fixed) || fixed <= 0)) {
        return NextResponse.json({ error: "Commission amount must be above 0" }, { status: 400 })
      }
      const next = { ...current, affiliate: primaryMethod(setup), affiliateSetup: setup }
      productDetails.collab = next
      if (fixed !== null) { productDetails.commission = { type: "fixed", amount: fixed }; delete productDetails.commissionRate }
      else if (rate !== null) { productDetails.commissionRate = rate; delete productDetails.commission }
      const summary = affiliateSetupSummary(setup)
      affiliateChange = { from: collabLabel(current), to: collabLabel(next) + (summary ? " (" + summary + ")" : "") }
    }
    if (adCodes !== undefined) {
      const parsed = parseAdCodes(adCodes, readAdCodes(productDetails))
      if (!parsed) return NextResponse.json({ error: "Each ad code needs a code, a platform, how long it's valid and the date received." }, { status: 400 })
      if (parsed.length) productDetails.adCodes = parsed
      else delete productDetails.adCodes
    }
    if (note !== undefined) {
      productDetails.note = note
    }
    if (cleanProducts !== undefined) {
      productDetails.products = cleanProducts.map(p => ({ ...p, name: p.name.trim() }))
      // Kept in `note` for older readers.
      productDetails.note = cleanProducts.map(p => p.name.trim()).filter(Boolean).join("\n")
    }
    if (trackingNumber !== undefined) {
      productDetails.trackingNumber = trackingNumber
    }
    // Usage rights (INS-039): UGC is always Yes. Every change is in History.
    let usageRightsChange: { from: string; to: string } | null = null
    if (usageRights !== undefined) {
      if (collabTypeOf(productDetails) === "ugc" && usageRights !== "granted") {
        return NextResponse.json({ error: "UGC always includes usage rights." }, { status: 400 })
      }
      const prevRights = typeof productDetails.usageRights === "string" ? productDetails.usageRights : ""
      if (usageRights !== prevRights) usageRightsChange = { from: usageRightsLabel(prevRights), to: usageRightsLabel(usageRights) }
      if (usageRights) productDetails.usageRights = usageRights
      else delete productDetails.usageRights
      // A new answer for the deal applies to every post: per-post overrides
      // are dropped, unless this same save sends the posts.
      if (usageRightsChange && paidCollabData === undefined && productDetails.paidCollab?.deliverables) {
        productDetails.paidCollab = {
          ...productDetails.paidCollab,
          deliverables: withoutPostUsageRights(getDeliverables(productDetails.paidCollab)),
        }
      }
    }
    if (driveLink !== undefined) {
      if (driveLink.trim()) productDetails.driveLink = driveLink.trim()
      else delete productDetails.driveLink
    }

    // ── Completed = every required post delivered (INS-037) ─────────────────
    // Moves there automatically when the last post owed is logged. A manual
    // "Mark as completed" before that is refused, unless an owner/manager
    // (this route already requires approveInfluencers) gives a reason, e.g.
    // the brand accepted 2 of 3. Leaving Posted clears it.
    const effectiveStatus = closedStatus ?? storedStatus
    const legacyUrl = typeof postUrl === "string" ? postUrl : record.post_url
    const progress = postsProgress(productDetails.paidCollab, legacyUrl, ugcOnly, singleDriveLink)
    const reason = typeof completedReason === "string" ? completedReason.trim().slice(0, 300) : ""
    let autoCompleted = false
    if (completed === true) {
      if (effectiveStatus !== "Posted") {
        return NextResponse.json({ error: "Only a Posted creator can be completed." }, { status: 409 })
      }
      if (!progress.complete && !reason) {
        return NextResponse.json(
          { error: completionBlockedMessage(progress), progress, reasonRequired: true },
          { status: 409 }
        )
      }
      productDetails.completed = true
      if (!progress.complete) {
        productDetails.completedOverride = {
          reason,
          delivered: progress.delivered,
          required: progress.required,
          by: session.user.id,
          at: new Date().toISOString(),
        }
      } else {
        delete productDetails.completedOverride
      }
    } else if (completed === false || (closedStatus !== undefined && closedStatus !== "Posted")) {
      productDetails.completed = false
      delete productDetails.completedOverride
    } else if (effectiveStatus === "Posted" && productDetails.completed !== true && progress.complete) {
      // Only when this save delivers the last post: a card someone moved back
      // to Posted on purpose isn't re-completed by an unrelated save.
      const before = safeParse(record.product_details)
      const wasComplete = storedStatus === "Posted" && postsProgress(
        before.paidCollab, record.post_url,
        isUgcOnly(collabTypeOf(before)), String(before.driveLink ?? "")
      ).complete
      if (!wasComplete) {
        productDetails.completed = true
        delete productDetails.completedOverride
        autoCompleted = true
      }
    }

    // ✅ Script/Content Status — a bulk-set across paidCollab.deliverables[],
    // not a column of their own. useClosedData's inferContentStatuses reads
    // these back as an "approved" / "pending" / null rollup over the whole
    // array, so the Post tab's one dropdown per field is exactly that rollup
    // control: setting it to a value applies that value to EVERY deliverable
    // (there is no per-deliverable UI on this tab — that lives in the
    // Influencer Profile's own Paid Collaboration editor, untouched here).
    //
    // Skipped entirely when `paidCollabData` was ALSO sent in this same
    // request (the Paid Collaboration editor's own save) — that payload is
    // already the full, authoritative deliverables array for this write, and
    // applying a rollup on top of it here would race the very save that just
    // set it.
    //
    // With zero deliverables yet (true for every row in this database today),
    // a single placeholder deliverable is created to hold the value — the same
    // shape components/table-sheet/profile-sidebar.tsx's own "add one more"
    // uses, so the Paid Collaboration editor reads back exactly what the Post
    // tab wrote if it's opened afterwards.
    if (paidCollabData === undefined && (scriptStatus !== undefined || contentStatus !== undefined)) {
      const existingPaid = (productDetails.paidCollab ?? {}) as Record<string, unknown>
      const existingDeliverables: Record<string, unknown>[] = Array.isArray(existingPaid.deliverables)
        ? (existingPaid.deliverables as Record<string, unknown>[])
        : []
      const nextDeliverables = existingDeliverables.length
        ? existingDeliverables.map((d) => ({
            ...d,
            ...(scriptStatus !== undefined ? { scriptStatus } : {}),
            ...(contentStatus !== undefined ? { contentStatus } : {}),
          }))
        : [
            {
              id: 1,
              name: "",
              scriptStatus: scriptStatus ?? "pending",
              scriptLink: "",
              scriptRevs: [],
              contentStatus: contentStatus ?? "pending",
              contentLink: "",
              contentRevs: [],
            },
          ]
      productDetails.paidCollab = { ...existingPaid, deliverables: nextDeliverables }
    }


    // ✅ Validate postUrl
    if (postUrl !== undefined && postUrl !== null && typeof postUrl !== "string") {
      return NextResponse.json({ error: "Invalid postUrl" }, { status: 400 })
    }

    const postKeys = (deliverableList: unknown, rowUrl: string | null | undefined) =>
      new Set(
        [rowUrl, ...getDeliverables(deliverableList).map((d) => d.postUrl)]
          .map((u) => postKey(u))
          .filter(Boolean)
      )
    const oldPaidCollab = safeParse(record.product_details).paidCollab
    const oldPostKeys = postKeys(oldPaidCollab, record.post_url)
    const newRowUrl = typeof postUrl === "string" ? postUrl : record.post_url
    const addedPostKeys = [...postKeys(productDetails.paidCollab, newRowUrl)].filter((k) => !oldPostKeys.has(k))
    const newPostUrl = addedPostKeys.length
      ? [newRowUrl, ...getDeliverables(productDetails.paidCollab).map((d) => d.postUrl)].find(
          (u) => postKey(u) === addedPostKeys[0]
        ) ?? null
      : null
    if (addedPostKeys.length) productDetails.needsReview = true
    if (completed === true || contentReviewed(productDetails.paidCollab)) delete productDetails.needsReview

    const oldDeliverables = getDeliverables(oldPaidCollab)
    const approved = { script: [] as string[], content: [] as string[] }
    const newDeliverables = getDeliverables(productDetails.paidCollab)
    newDeliverables.forEach((d, i) => {
      const before = oldDeliverables.find((o) => o.id === d.id) ?? oldDeliverables[i]
      const label = d.name?.trim() || `Deliverable ${i + 1}`
      if (d.scriptStatus === "approved" && before?.scriptStatus !== "approved") approved.script.push(label)
      if (d.contentStatus === "approved" && before?.contentStatus !== "approved") approved.content.push(label)
    })
    const approvedWhat = (["script", "content"] as const)
      .filter((k) => approved[k].length)
      .map((k) => (newDeliverables.length <= 1 ? k : `${k} (${approved[k].join(", ")})`))
      .join(" and ")

    // ── Usage rights period (INS-040) ─────────────────────────────────────
    let periodChange: { from: string; to: string } | null = null
    if (usageRightsPeriod !== undefined && usageRightsPeriod !== (productDetails.usageRightsPeriod ?? "")) {
      periodChange = { from: usageRightsPeriodLabel(productDetails.usageRightsPeriod), to: usageRightsPeriodLabel(usageRightsPeriod) }
      if (usageRightsPeriod) productDetails.usageRightsPeriod = usageRightsPeriod
      else delete productDetails.usageRightsPeriod
      delete productDetails.usageRightsAlertFor
    }
    // Content received (UGC): the period counts from it when nothing is posted.
    if (!productDetails.contentReceivedAt && (
      String(productDetails.driveLink ?? "").trim() ||
      getDeliverables(productDetails.paidCollab).some((d) => (d.driveLink ?? "").trim())
    )) {
      productDetails.contentReceivedAt = new Date().toISOString()
    }

    // ✅ Base update payload
    let updateData: any = {
      product_details: JSON.stringify(productDetails),
      updated_at: new Date(),
    }

    // ✅ Post URL — persisted so the "Posted" stage can require evidence of a
    // published post. An empty string clears it.
    if (postUrl !== undefined) {
      updateData.post_url = typeof postUrl === "string" ? (postUrl.trim() || null) : null
    }

    if (notes !== undefined) {
      updateData.notes = typeof notes === "string" ? (notes || null) : null
    }

    if (agreedRate !== undefined) {
      updateData.agreed_rate = agreedRate && agreedRate > 0 ? agreedRate : null
    }
    if (paidFee) Object.assign(updateData, paidFee)

    // ✅ Order tab fields with their own columns — an empty string clears them.
    if (shippedAt !== undefined) {
      updateData.shipped_at = shippedAt ? new Date(shippedAt) : null
    }
    if (deliveredAt !== undefined) {
      updateData.delivered_at = deliveredAt ? new Date(deliveredAt) : null
    }
    if (deadline !== undefined) {
      updateData.deadline = deadline ? new Date(deadline) : null
    }
    if (currency !== undefined) {
      updateData.currency = currency || null
    }
    if (deliverables !== undefined) {
      updateData.deliverables = deliverables || null
    }

    // ✅ Post tab fields with their own columns — an empty string/blank clears
    // them, same convention as the Order tab fields above.
    if (postedAt !== undefined) {
      updateData.posted_at = postedAt ? new Date(postedAt) : null
    }
    // likes/comments/engagement come from a free-text input, so a human can
    // type shorthand ("10K", "1.5M", "25%") instead of a plain integer.
    // parseMetricInput handles that shorthand and always returns a finite
    // whole number (0 for blank/unparseable) — see its own comment in
    // lib/post-tracker-status.ts for why this must be shared with the
    // client's optimistic update in useClosedData.ts.
    if (likes !== undefined) {
      updateData.likes_count = parseMetricInput(likes)
    }
    if (comments !== undefined) {
      updateData.comments_count = parseMetricInput(comments)
    }
    if (engagement !== undefined) {
      updateData.engagement_count = parseMetricInput(engagement)
    }
    if (views !== undefined) {
      updateData.views_count = parseMetricInput(views)
    }
    if (internalRating !== undefined) {
      updateData.internal_rating = internalRating === "" || internalRating === null ? null : Number(internalRating)
    }

    // ✅ Apply pipeline mapping
    //
    // mapClosedToPipelineFields's "Posted" case keeps `currentRecord.posted_at`
    // when the row already has one, else stamps `new Date()` — it has no way to
    // know about a `postedAt` this SAME request just set above, so without this
    // it would silently overwrite a manually-typed Posted At with "now" on the
    // very save that's meant to persist it. Feeding the resolved value back
    // into the record the mapper reads keeps mapClosedToPipelineFields as the
    // one place stage-derived fields are computed, rather than overriding its
    // output afterwards.
    if (closedStatus !== undefined) {
      const recordForMapping = updateData.posted_at !== undefined
        ? { ...record, posted_at: updateData.posted_at }
        : record
      const mapped = mapClosedToPipelineFields(closedStatus, recordForMapping)
      Object.assign(updateData, mapped)
    }

    // ✅ Update DB
    // ── Write ────────────────────────────────────────────────────────────────
    // updateMany, not update().
    //
    // MEASURED against this deployment's database (median of 5, ~317ms baseline
    // round trip to the shared host):
    //
    //   raw SQL UPDATE .................  412ms   (1 round trip)
    //   prisma.updateMany ..............  1430ms
    //   prisma.update({ select }) ......  1839ms  (~5.8 round trips)
    //
    // `update` wraps itself in an implicit transaction and reads the row back:
    // BEGIN, UPDATE, SELECT, COMMIT. On MyISAM — every table here — the
    // transaction does nothing at all, since MyISAM is not transactional. This
    // call had no `select` either, so the read-back pulled the WHOLE row,
    // Text columns included, on the critical path of every card move.
    //
    // The client returns `{ ok: true }` without reading this body
    // (hooks/useClosedData.ts), so the echo was never used.
    const writeResult = await timeStep("closed.write", () =>
      prisma.brandInfluencer.updateMany({
        where: { id: brandInfluencerId, brand_id: brandId },
        data: updateData,
      })
    )

    // update() threw P2025 for a missing row, which the catch below reported as
    // a 500. updateMany reports a count, so the row is now correctly a 404.
    if (writeResult.count === 0) {
      return NextResponse.json({ error: "Record not found" }, { status: 404 })
    }

    if (updateData.approval_status !== undefined) {
      await logApprovalChanges({
        brandId,
        userId: session.user.id,
        changes: [{ id: brandInfluencerId, from: record.approval_status }],
        to: updateData.approval_status,
      })
    }

    // ── History ─────────────────────────────────────────────────────────────
    // Every Post Tracker move: a stage change, or Mark as completed / undone.
    // logStageMove skips a save that didn't change the column, merges moves
    // within 10s, and drops a move that ends where it started.
    if (closedStatus !== undefined || completed !== undefined) {
      const override = completed === true && !progress.complete && reason
      logStageMove({
        brandId,
        userId: session.user.id,
        action: "posttracker.stage_changed",
        entityId: brandInfluencerId,
        from: historyFrom,
        // The person's move ends at Posted; the automatic step is its own entry.
        to: postTrackerStageLabel(productDetails.closedStatus, autoCompleted ? false : productDetails.completed, record.stage),
        ...(override ? { details: { reason: `Accepted with ${progress.delivered} of ${progress.required}: ${reason}` } } : {}),
      }).catch(console.error)
    }
    if (autoCompleted) {
      logStageMove({
        brandId,
        userId: session.user.id,
        action: "posttracker.stage_changed",
        entityId: brandInfluencerId,
        from: "Posted",
        to: "Completed",
        automaticSource: ALL_POSTS_DELIVERED_SOURCE,
      }).catch(console.error)
    }

    if (periodChange) {
      logActivity({
        brandId, userId: session.user.id, action: "influencer.usage_rights_period_changed",
        entityType: "brand_influencer", entityId: brandInfluencerId, details: periodChange,
      }).catch(console.error)
    }
    if (addonChange) {
      logActivity({
        brandId, userId: session.user.id, action: "influencer.addon_added",
        entityType: "brand_influencer", entityId: brandInfluencerId, details: addonChange,
      }).catch(console.error)
    }
    if (affiliateChange) {
      logActivity({
        brandId, userId: session.user.id, action: "influencer.affiliate_added",
        entityType: "brand_influencer", entityId: brandInfluencerId, details: affiliateChange,
      }).catch(console.error)
    }
    if (usageRightsChange) {
      logActivity({
        brandId, userId: session.user.id, action: "influencer.usage_rights_changed",
        entityType: "brand_influencer", entityId: brandInfluencerId, details: usageRightsChange,
      }).catch(console.error)
    }
    if (dealChange) {
      logActivity({
        brandId,
        userId: session.user.id,
        action: "posttracker.deal_changed",
        entityType: "brand_influencer",
        entityId: brandInfluencerId,
        details: dealChange,
      }).catch(console.error)
    }

    // Rights taken away (INS-041): trash the saved Drive files, log, alert.
    {
      const beforeDetails = safeParse(record.product_details)
      if (rightsWereRemoved(beforeDetails, productDetails)) {
        const actorId = session.user.id
        const scope = beforeDetails.usageRights === "granted" && productDetails.usageRights === "not_granted" ? "deal" : "post"
        after(() => handleRightsRemoved({ brandId, brandInfluencerId, userId: actorId, scope }).catch(console.error))
      }
    }

    if (addedPostKeys.length) {
      const actorId = session.user.id
      after(() => notifyPostLanded(brandId, brandInfluencerId, { detected: false, postUrl: newPostUrl, excludeUserId: actorId }))
    }
    if (approvedWhat) {
      const actorId = session.user.id
      const approverName = session.user.name ?? null
      after(() => notifyContentApproved(brandId, brandInfluencerId, { what: approvedWhat, approverName, excludeUserId: actorId }))
    }

    // Same shape as before, built from what was written rather than read back.
    return NextResponse.json({
      success: true,
      data: { id: brandInfluencerId, ...updateData },
    })
  } catch (err: any) {
    console.error("PATCH closed error:", err)

    return NextResponse.json(
      { error: "Server error", detail: err?.message },
      { status: 500 }
    )
  }
}