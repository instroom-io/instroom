// ─── Collaboration Type: 3 types + add-ons (INS-038) ─────────────────────────
// Seeding, Gifting or UGC, set once on the Deal Agreed pop-up. Paid and
// Affiliate are add-ons on top of a type (basic version until INS-044/045).
//
// Stored in BrandInfluencer.product_details:
//   collab       = { type, paid, affiliate }   ← the source of truth
//   campaignType = type                         ← kept in step, for display
//
// Deals saved before the redesign have only the old campaignType (11 ids). They
// are mapped here on read (LEGACY_COLLAB), so the app shows the new types
// before scripts/migrate-collab-types.ts has saved them. Careful: the old
// "gifting" id meant No Obligation, i.e. Seeding — never read a raw
// campaignType, always go through collabOf().
//
// Client-safe: no server imports.

import { parseAffiliateSetup, primaryMethod, type AffiliateSetup } from "@/lib/affiliate-setup"
import { parseAdsSetup, type AdsSetup } from "@/lib/ads-setup"

export type CollabType = "seeding" | "gifting" | "ugc"
export type AffiliateMethod = "link" | "code" | "tiktok-shop"

export interface Collab {
  type: CollabType
  paid: boolean
  /** Null = no Affiliate. With a setup, the method that stands for it (older readers). */
  affiliate: AffiliateMethod | null
  /** Methods per platform (INS-045), see lib/affiliate-setup. */
  affiliateSetup?: AffiliateSetup
  /** Ads add-on (INS-046): how each platform runs the ad, see lib/ads-setup. */
  ads?: AdsSetup
}

/** What the Deal Agreed pop-up sends next to the type. */
export type CollabAddons = Pick<Collab, "paid" | "affiliate" | "affiliateSetup" | "ads">

export const COLLAB_TYPE_IDS: CollabType[] = ["seeding", "gifting", "ugc"]

export const COLLAB_TYPE_INFO: Record<CollabType, { title: string; description: string }> = {
  seeding: { title: "Seeding", description: "No post required. Posts are still tracked." },
  gifting: { title: "Gifting", description: "In exchange for a post. A post is required." },
  ugc:     { title: "UGC",     description: "For content, with usage rights. Posting is optional." },
}

export const AFFILIATE_METHODS: { id: AffiliateMethod; label: string }[] = [
  { id: "link", label: "Affiliate link" },
  { id: "code", label: "Discount code" },
  { id: "tiktok-shop", label: "TikTok Shop product link" },
]

/** The 11 types before the redesign → type + add-ons (developer handoff). */
export const LEGACY_COLLAB: Record<string, Collab> = {
  "gifting":            { type: "seeding", paid: false, affiliate: null },
  "gifting-content":    { type: "gifting", paid: false, affiliate: null },
  "paid":               { type: "gifting", paid: true,  affiliate: null },
  "ugc":                { type: "ugc",     paid: false, affiliate: null },
  "ugc-paid":           { type: "ugc",     paid: true,  affiliate: null },
  "affiliate":          { type: "gifting", paid: false, affiliate: "link" },
  "affiliate-discount": { type: "gifting", paid: false, affiliate: "code" },
  "tiktok-shop":        { type: "gifting", paid: false, affiliate: "tiktok-shop" },
  "paid-affiliate":     { type: "gifting", paid: true,  affiliate: "link" },
  "tiktok-shop-paid":   { type: "gifting", paid: true,  affiliate: "tiktok-shop" },
  "ambassador":         { type: "gifting", paid: false, affiliate: null },
}

export const LEGACY_COLLAB_LABELS: Record<string, string> = {
  "gifting": "Gifting – No Obligation", "gifting-content": "Gifting with Content", "paid": "Paid",
  "affiliate": "Affiliate – Commission Link", "affiliate-discount": "Affiliate – Discount Code", "ugc": "UGC",
  "tiktok-shop": "TikTok Shop", "paid-affiliate": "Paid + Affiliate", "ugc-paid": "UGC + Paid",
  "tiktok-shop-paid": "TikTok Shop + Paid", "ambassador": "Ambassador",
}

export const isCollabType = (v: unknown): v is CollabType => COLLAB_TYPE_IDS.includes(v as CollabType)
const isAffiliateMethod = (v: unknown): v is AffiliateMethod => AFFILIATE_METHODS.some((m) => m.id === v)

/** Validates a collab sent by a client (or stored). Seeding never has add-ons. */
export function parseCollab(raw: unknown): Collab | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as { type?: unknown; paid?: unknown; affiliate?: unknown; affiliateSetup?: unknown; ads?: unknown }
  if (!isCollabType(r.type)) return null
  if (r.type === "seeding") return { type: "seeding", paid: false, affiliate: null }
  const affiliate = isAffiliateMethod(r.affiliate) ? r.affiliate : null
  const setup = affiliate ? parseAffiliateSetup(r.affiliateSetup) : undefined
  // Any object (even {}: Ads on YouTube only) means Ads is ticked.
  const ads = r.ads === true || (r.ads !== null && typeof r.ads === "object") ? parseAdsSetup(r.ads) ?? {} : undefined
  return {
    type: r.type, paid: r.paid === true,
    affiliate: setup ? primaryMethod(setup) : affiliate,
    ...(setup ? { affiliateSetup: setup } : {}),
    ...(ads ? { ads } : {}),
  }
}

/** The deal's collab from product_details: the saved one, else the old campaignType mapped. */
export function collabOf(productDetails: unknown): Collab | null {
  const d = (productDetails ?? {}) as { collab?: unknown; campaignType?: unknown }
  return parseCollab(d.collab) ?? (typeof d.campaignType === "string" ? LEGACY_COLLAB[d.campaignType] ?? null : null)
}

export const collabTypeOf = (productDetails: unknown): CollabType | null => collabOf(productDetails)?.type ?? null

/** "Gifting · Paid · Affiliate" */
export function collabLabel(c: (Pick<Collab, "type" | "paid" | "affiliate"> & { ads?: AdsSetup }) | null | undefined): string {
  if (!c) return "Not set"
  return [COLLAB_TYPE_INFO[c.type].title, c.paid ? "Paid" : null, c.affiliate ? "Affiliate" : null, c.ads ? "Ads" : null].filter(Boolean).join(" · ")
}

/**
 * UGC without Affiliate (INS-048): delivers content, not posts. Content
 * received moves it to "Posted / Content received", and the No post rule is
 * off. UGC with Affiliate still owes a post, so the rule stays on.
 */
export const isUgcContentOnly = (c: Pick<Collab, "type" | "affiliate"> | null | undefined) =>
  c?.type === "ugc" && !c.affiliate

/** Seeding: no post is owed. */
export const isSeeding = (type: unknown) => type === "seeding"
export const isUgcType = (type: unknown) => type === "ugc"

// ─── Usage rights (INS-039) ──────────────────────────────────────────────────
// Stored as product_details.usageRights: "granted" (Yes) or "not_granted" (No).
// Older deals may still hold "pending" or nothing. Content is saved to the
// brand's Google Drive only when it's "granted".

export type UsageRightsAnswer = "granted" | "not_granted"

/** Asked on the pop-up for Gifting; UGC is always Yes; Seeding isn't asked. */
export const asksUsageRights = (type: unknown) => type === "gifting"
export const usageRightsLocked = (type: unknown) => type === "ugc"

export const USAGE_RIGHTS_LINE = "The brand may download, save and reuse the creator's content."
export const USAGE_RIGHTS_YES_TIP = "Instroom saves their content to your Google Drive."
export const USAGE_RIGHTS_NO_TIP = "Content is not saved. Only the post link is kept."

export function usageRightsLabel(v: unknown): string {
  if (v === "granted") return "Yes"
  if (v === "not_granted") return "No"
  if (v === "pending") return "Pending"
  return "Not answered"
}

// ─── Usage rights period (INS-040) ───────────────────────────────────────────
// "For how long?" when usage rights = Yes. Stored as
// product_details.usageRightsPeriod ("" = not discussed yet). Counted from the
// first post date, or from when content was received (contentReceivedAt) if
// nothing is posted yet. The team is alerted ALERT_DAYS before it ends.

export type UsageRightsPeriod = "" | "30" | "60" | "90" | "180" | "365" | "none"

export const USAGE_RIGHTS_PERIODS: { value: UsageRightsPeriod; label: string }[] = [
  { value: "",     label: "Not discussed yet (update later)" },
  { value: "30",   label: "30 days" },
  { value: "60",   label: "60 days" },
  { value: "90",   label: "90 days" },
  { value: "180",  label: "180 days" },
  { value: "365",  label: "365 days" },
  { value: "none", label: "No end date" },
]
export const USAGE_RIGHTS_ALERT_DAYS = 7

export const isUsageRightsPeriod = (v: unknown): v is UsageRightsPeriod =>
  USAGE_RIGHTS_PERIODS.some((p) => p.value === v)

export const usageRightsPeriodLabel = (v: unknown) =>
  USAGE_RIGHTS_PERIODS.find((p) => p.value === (v ?? ""))?.label.replace(" (update later)", "") ?? "Not discussed yet"

const DAY = 86_400_000
const toDate = (v: unknown): Date | null => {
  if (!v) return null
  const d = new Date(String(v).length === 10 ? `${v}T00:00:00Z` : String(v))
  return Number.isNaN(d.getTime()) ? null : d
}

/** When the period starts: the first post date, else when content was received. */
export function usageRightsStart(input: {
  postedAt?: unknown
  deliverables?: { postDate?: unknown; postUrl?: unknown }[] | null
  contentReceivedAt?: unknown
}): Date | null {
  const posts = [toDate(input.postedAt), ...(input.deliverables ?? []).filter((d) => String(d.postUrl ?? "").trim()).map((d) => toDate(d.postDate))]
    .filter((d): d is Date => d !== null)
  if (posts.length) return new Date(Math.min(...posts.map((d) => d.getTime())))
  return toDate(input.contentReceivedAt)
}

export type UsageRightsTimeline =
  | { kind: "not-set" }                       // Yes, but "Not discussed yet"
  | { kind: "no-end" }
  | { kind: "not-started"; days: number }     // period set, nothing posted / received yet
  | { kind: "active" | "ending" | "ended"; end: Date; daysLeft: number }

/** Where the period stands today. Null when usage rights aren't Yes. */
export function usageRightsTimeline(
  rights: unknown,
  period: unknown,
  start: Date | null,
  now: Date = new Date()
): UsageRightsTimeline | null {
  if (rights !== "granted") return null
  if (!period) return { kind: "not-set" }
  if (period === "none") return { kind: "no-end" }
  const days = Number(period)
  if (!start) return { kind: "not-started", days }
  const end = new Date(start.getTime() + days * DAY)
  const daysLeft = Math.ceil((end.getTime() - now.getTime()) / DAY)
  return { kind: daysLeft < 0 ? "ended" : daysLeft <= USAGE_RIGHTS_ALERT_DAYS ? "ending" : "active", end, daysLeft }
}

const fmtDay = (d: Date) => d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })

/** One line for the profile, e.g. "Usage rights end 12 Jan 2027 (in 5 days)". */
export function usageRightsTimelineText(t: UsageRightsTimeline): string {
  switch (t.kind) {
    case "not-set": return "Usage rights period not discussed yet. Set \"For how long?\" once agreed."
    case "no-end": return "Usage rights have no end date."
    case "not-started": return `Usage rights run ${t.days} days from the first post or content received.`
    case "ended": return `Usage rights ended ${fmtDay(t.end)}. Stop reusing this content.`
    case "ending": return `Usage rights end ${fmtDay(t.end)} (${t.daysLeft === 0 ? "today" : `in ${t.daysLeft} day${t.daysLeft === 1 ? "" : "s"}`}).`
    case "active": return `Usage rights end ${fmtDay(t.end)}.`
  }
}

/** Confirmation before switching usage rights from Yes to No (INS-041). */
export const REMOVE_RIGHTS_TITLE = "Remove usage rights?"
export function removeRightsMessage(who: string, scope: "deal" | "post" = "deal"): string {
  return (
    `${who} will no longer give usage rights${scope === "post" ? " for this post" : ""}. ` +
    "The files Instroom saved to your Google Drive for " + (scope === "post" ? "this post" : "this creator") +
    " move to the Drive trash (you can restore them there for 30 days). " +
    "Your team is alerted to stop any ads or reposts using this content."
  )
}
