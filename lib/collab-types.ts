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

export type CollabType = "seeding" | "gifting" | "ugc"
export type AffiliateMethod = "link" | "code" | "tiktok-shop"

export interface Collab {
  type: CollabType
  paid: boolean
  affiliate: AffiliateMethod | null
}

/** What the Deal Agreed pop-up sends next to the type. */
export type CollabAddons = Pick<Collab, "paid" | "affiliate">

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
  const r = raw as { type?: unknown; paid?: unknown; affiliate?: unknown }
  if (!isCollabType(r.type)) return null
  if (r.type === "seeding") return { type: "seeding", paid: false, affiliate: null }
  return { type: r.type, paid: r.paid === true, affiliate: isAffiliateMethod(r.affiliate) ? r.affiliate : null }
}

/** The deal's collab from product_details: the saved one, else the old campaignType mapped. */
export function collabOf(productDetails: unknown): Collab | null {
  const d = (productDetails ?? {}) as { collab?: unknown; campaignType?: unknown }
  return parseCollab(d.collab) ?? (typeof d.campaignType === "string" ? LEGACY_COLLAB[d.campaignType] ?? null : null)
}

export const collabTypeOf = (productDetails: unknown): CollabType | null => collabOf(productDetails)?.type ?? null

/** "Gifting · Paid · Affiliate" */
export function collabLabel(c: Pick<Collab, "type" | "paid" | "affiliate"> | null | undefined): string {
  if (!c) return "Not set"
  return [COLLAB_TYPE_INFO[c.type].title, c.paid ? "Paid" : null, c.affiliate ? "Affiliate" : null].filter(Boolean).join(" · ")
}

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
