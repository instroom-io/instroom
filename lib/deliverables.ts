// Campaign deliverables — the ONE source of truth shared by the Pipeline
// hand-over, the Influencer Profile and the Post Tracker.
//
// Stored where the Paid Collaboration editor already keeps them:
// BrandInfluencer.product_details (JSON) → paidCollab.deliverables[]. Gifting
// and Paid use the same array; each entry is one expected post, and its
// `postUrl` is the link that fulfils it. No new column or table — the shape is
// the existing CollabDeliverable plus the optional postUrl/postDate the
// Paid Collaboration editor (components/table-sheet/profile-sidebar.tsx)
// already models.

export interface CampaignDeliverable {
  id: number
  name: string
  scriptStatus: string
  scriptLink: string
  scriptRevs: { num: number; date: string; notes: string }[]
  contentStatus: string
  contentLink: string
  contentRevs: { num: number; date: string; notes: string }[]
  postUrl?: string
  postDate?: string
  /** This post's own metrics. The row-level likes/comments/views are their sum. */
  likes?: number | null
  comments?: number | null
  views?: number | null
  driveLink?: string
  /** Unset falls back to the influencer-level value. */
  usageRights?: string
  /** Ad-only post (INS-046): not public, so metrics aren't fetched. Counts as posted. */
  adOnly?: boolean
  /** The deal slot this post fills (lib/deal-posts), e.g. instagram + story. */
  platform?: string
  format?: string
}

/** Sum one metric across deliverables; null when no deliverable has it. */
export function sumDeliverableMetric(
  list: CampaignDeliverable[],
  key: "likes" | "comments" | "views"
): number | null {
  let total: number | null = null
  for (const d of list) {
    const v = d[key]
    if (typeof v === "number" && Number.isFinite(v)) total = (total ?? 0) + v
  }
  return total
}

/** Same upper bound as the Paid Collaboration editor's "How many?" select. */
export const MAX_DELIVERABLES = 10
const MAX_NAME_LENGTH = 200


/** Same blank shape the closed PATCH route's placeholder deliverable uses. */
export function blankDeliverable(id: number, name = ""): CampaignDeliverable {
  return {
    id, name,
    scriptStatus: "pending", scriptLink: "", scriptRevs: [],
    contentStatus: "pending", contentLink: "", contentRevs: [],
    postUrl: "", postDate: "",
  }
}

export function contentReviewed(paidCollab: unknown): boolean {
  const list = getDeliverables(paidCollab)
  return list.length > 0 && list.every((d) => ["approved", "revision_requested", "n_a"].includes(d.contentStatus))
}

/** Reads the deliverables array out of a paidCollab object, tolerating any shape. */
export function getDeliverables(paidCollab: unknown): CampaignDeliverable[] {
  const list = (paidCollab as { deliverables?: unknown } | null | undefined)?.deliverables
  return Array.isArray(list) ? (list as CampaignDeliverable[]) : []
}

/**
 * Validates deliverable names sent by a client: an array of 1..MAX strings.
 * Returns the trimmed names, or null when the input is not acceptable.
 */
export function parseDeliverableNames(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_DELIVERABLES) return null
  if (!raw.every((n) => typeof n === "string")) return null
  return (raw as string[]).map((n) => n.trim().slice(0, MAX_NAME_LENGTH))
}

/**
 * Resizes/renames an existing deliverables array to match `names`. Existing
 * entries keep their data (links, review statuses) by position, so a row that
 * already has deliverables never loses them to a re-selection.
 */
export function applyDeliverableNames(existing: unknown, names: string[]): CampaignDeliverable[] {
  const current = getDeliverables({ deliverables: existing })
  const maxId = current.reduce((m, d) => Math.max(m, Number(d.id) || 0), 0)
  return names.map((name, i) =>
    current[i]
      ? { ...current[i], name: name || current[i].name }
      : blankDeliverable(maxId + i + 1, name)
  )
}

/**
 * The link fulfilling a deliverable. The row-level post_url predates
 * deliverables, so it stands in for the FIRST deliverable when that one has no
 * link of its own — existing Posted rows keep counting their post.
 */
export function deliverablePostUrl(d: CampaignDeliverable, index: number, legacyPostUrl?: string | null): string {
  const own = (d.postUrl ?? "").trim()
  if (own) return own
  return index === 0 ? (legacyPostUrl ?? "").trim() : ""
}

// These take the collaboration TYPE (lib/collab-types: seeding / gifting /
// ugc), never a raw stored campaignType — the old "gifting" id meant Seeding.
/** UGC: delivered content (a Drive link) counts, posted or not. */
export const isUgcOnly = (collabType: unknown) => collabType === "ugc"
/** Seeding: no post is owed. */
export const isNoPostRequired = (collabType: unknown) => collabType === "seeding"

export function getDeliverableProgress(paidCollab: unknown, legacyPostUrl?: string | null, driveLinkCounts = false) {
  const list = getDeliverables(paidCollab)
  const posted = list.filter((d, i) =>
    Boolean(deliverablePostUrl(d, i, legacyPostUrl)) || (driveLinkCounts && Boolean((d.driveLink ?? "").trim()))
  ).length
  return { total: list.length, posted, complete: list.length > 0 && posted === list.length }
}

export function effectiveUsageRights(d: CampaignDeliverable | undefined, influencerRights?: string | null): string {
  return d?.usageRights || influencerRights || ""
}

/** granted: any content granted; saved: granted with a Drive link. */
export function ugcStatus(productDetails: { usageRights?: unknown; driveLink?: unknown; paidCollab?: unknown }) {
  const rights = typeof productDetails.usageRights === "string" ? productDetails.usageRights : ""
  const list = getDeliverables(productDetails.paidCollab)
  if (list.length === 0) {
    const granted = rights === "granted"
    return { granted, saved: granted && Boolean(String(productDetails.driveLink ?? "").trim()) }
  }
  const grantedItems = list.filter(d => effectiveUsageRights(d, rights) === "granted")
  return { granted: grantedItems.length > 0, saved: grantedItems.some(d => Boolean((d.driveLink ?? "").trim())) }
}

/** The deliverables with no per-post usage rights, so the deal's answer applies to every post (INS-039). */
export function withoutPostUsageRights<T extends { usageRights?: string }>(list: T[]): T[] {
  return list.map((d) => {
    const copy = { ...d }
    delete copy.usageRights
    return copy
  })
}
