// ─── Deal: platforms and posts required by format (INS-042 + INS-036) ────────
// Set on the Deal Agreed pop-up and changed only through "Edit deal". Stored in
// BrandInfluencer.product_details.deal; each required post is also one entry
// in paidCollab.deliverables (tagged with its platform + format), so the Post
// tab, post detection and the Completed rule (INS-037) keep working off the
// same array.
//
// Client-safe: no server imports.

import { blankDeliverable, deliverablePostUrl, getDeliverables, type CampaignDeliverable } from "@/lib/deliverables"

export const DEAL_PLATFORMS = [
  { id: "instagram", label: "Instagram", formats: [
    { id: "reel", label: "Reel", plural: "Reels" },
    { id: "feed", label: "Feed post", plural: "Feed posts" },
    { id: "story", label: "Story", plural: "Stories" },
  ] },
  { id: "tiktok", label: "TikTok", formats: [
    { id: "video", label: "Video", plural: "Videos" },
    { id: "story", label: "Story", plural: "Stories" },
  ] },
  { id: "youtube", label: "YouTube", formats: [
    { id: "video", label: "Video", plural: "Videos" },
    { id: "short", label: "Short", plural: "Shorts" },
  ] },
  { id: "facebook", label: "Facebook", formats: [
    { id: "reel", label: "Reel", plural: "Reels" },
    { id: "post", label: "Post", plural: "Posts" },
    { id: "story", label: "Story", plural: "Stories" },
  ] },
] as const

export type DealPlatformId = (typeof DEAL_PLATFORMS)[number]["id"]
/** platform → format → posts required. */
export type DealPosts = Partial<Record<string, Record<string, number>>>

/** What the Deal Agreed pop-up sends. */
export type DealInput = Pick<Deal, "platforms" | "posts">

export interface Deal {
  platforms: DealPlatformId[]
  posts: DealPosts
  /** False on deals filled in from old data, until someone checks them. */
  confirmed: boolean
}

/** Per format; the whole deal is capped at MAX_DEAL_POSTS. */
export const MAX_PER_FORMAT = 20
export const MAX_DEAL_POSTS = 40

const platformDef = (id: string) => DEAL_PLATFORMS.find((p) => p.id === id)
export const isDealPlatform = (id: string): id is DealPlatformId => Boolean(platformDef(id))

/** Seeding: no post is owed, so no count is asked. Takes the collab type (lib/collab-types). */
export const dealNeedsPosts = (collabType: unknown) => collabType !== "seeding"
/** UGC counts content pieces, posted or not. */
export const isUgcDeal = (collabType: unknown) => collabType === "ugc"

/** Map a creator's profile platform ("Instagram", "tiktok", …) to a deal platform. */
export function dealPlatformFor(profilePlatform: unknown): DealPlatformId | null {
  const p = String(profilePlatform ?? "").toLowerCase()
  if (p.includes("insta")) return "instagram"
  if (p.includes("tiktok")) return "tiktok"
  if (p.includes("youtube")) return "youtube"
  if (p.includes("facebook")) return "facebook"
  return null
}

export function formatCount(posts: DealPosts, platform: string, format: string): number {
  const n = posts[platform]?.[format]
  return typeof n === "number" && Number.isFinite(n) ? n : 0
}

/** Required posts in DEAL_PLATFORMS order: [platform, format, count][]. */
export function dealLines(deal: Pick<Deal, "platforms" | "posts">) {
  const lines: { platform: DealPlatformId; format: string; count: number }[] = []
  for (const p of DEAL_PLATFORMS) {
    if (!deal.platforms.includes(p.id)) continue
    for (const f of p.formats) {
      const count = formatCount(deal.posts, p.id, f.id)
      if (count > 0) lines.push({ platform: p.id, format: f.id, count })
    }
  }
  return lines
}

export const dealTotal = (deal: Pick<Deal, "platforms" | "posts">) =>
  dealLines(deal).reduce((s, l) => s + l.count, 0)

/** Ticked platforms with no format above 0. */
export const platformsMissingPosts = (deal: Pick<Deal, "platforms" | "posts">) =>
  deal.platforms.filter((p) => !(platformDef(p)?.formats ?? []).some((f) => formatCount(deal.posts, p, f.id) > 0))

export function formatLabel(platform: string, format: string, count: number): string {
  const f = platformDef(platform)?.formats.find((x) => x.id === format)
  if (!f) return format
  return count === 1 ? f.label : f.plural
}

/** "Instagram: 1 Reel + 3 Stories · TikTok: 1 Video" */
export function dealBreakdown(deal: Pick<Deal, "platforms" | "posts">): string {
  return DEAL_PLATFORMS.filter((p) => deal.platforms.includes(p.id))
    .map((p) => {
      const parts = dealLines(deal).filter((l) => l.platform === p.id)
        .map((l) => `${l.count} ${formatLabel(l.platform, l.format, l.count)}`)
      return parts.length ? `${p.label}: ${parts.join(" + ")}` : null
    })
    .filter(Boolean)
    .join(" · ")
}

export const postNoun = (ugc: boolean, n: number) =>
  ugc ? (n === 1 ? "content piece" : "content pieces") : (n === 1 ? "post" : "posts")

/** "Total required: 5 posts (Instagram: 1 Reel + 3 Stories · TikTok: 1 Video)" */
export function dealTotalLine(deal: Pick<Deal, "platforms" | "posts">, ugc = false): string {
  const total = dealTotal(deal)
  return `Total required: ${total} ${postNoun(ugc, total)}${total ? ` (${dealBreakdown(deal)})` : ""}`
}

/** One History line: "Instagram: 1 Reel · 3 Stories" or "No post required". */
export const dealSummary = (deal: Pick<Deal, "platforms" | "posts"> | null) =>
  !deal ? "Not set" : dealTotal(deal) === 0 ? `No post required (${deal.platforms.map((p) => platformDef(p)?.label ?? p).join(", ")})` : dealBreakdown(deal)

/**
 * Validates a deal sent by a client. `needsPosts` is false for Seeding.
 * Returns the cleaned deal, or an error message.
 */
export function parseDeal(raw: unknown, needsPosts: boolean): { deal: Deal } | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "Invalid deal" }
  const r = raw as { platforms?: unknown; posts?: unknown }
  if (!Array.isArray(r.platforms)) return { error: "Invalid deal platforms" }
  const platforms = DEAL_PLATFORMS.map((p) => p.id).filter((id) => (r.platforms as unknown[]).includes(id))
  if (platforms.length === 0) return { error: "Pick at least one platform" }
  const posts: DealPosts = {}
  if (needsPosts) {
    const rawPosts = (r.posts && typeof r.posts === "object" ? r.posts : {}) as Record<string, unknown>
    for (const p of platforms) {
      const rawFormats = (rawPosts[p] && typeof rawPosts[p] === "object" ? rawPosts[p] : {}) as Record<string, unknown>
      const formats: Record<string, number> = {}
      for (const f of platformDef(p)!.formats) {
        const n = Number(rawFormats[f.id] ?? 0)
        if (!Number.isInteger(n) || n < 0 || n > MAX_PER_FORMAT) return { error: `Invalid post count for ${p} ${f.id}` }
        if (n > 0) formats[f.id] = n
      }
      posts[p] = formats
    }
    const deal = { platforms, posts }
    if (platformsMissingPosts(deal).length) return { error: "Pick at least one format on each platform" }
    if (dealTotal(deal) > MAX_DEAL_POSTS) return { error: `At most ${MAX_DEAL_POSTS} posts per deal` }
  }
  return { deal: { platforms, posts, confirmed: true } }
}

/** Reads a stored deal out of product_details, tolerating any shape. */
export function readDeal(productDetails: unknown): Deal | null {
  const raw = (productDetails as { deal?: unknown } | null | undefined)?.deal
  if (!raw || typeof raw !== "object") return null
  const r = raw as { platforms?: unknown; posts?: unknown; confirmed?: unknown }
  if (!Array.isArray(r.platforms)) return null
  const platforms = (r.platforms as unknown[]).filter((p): p is DealPlatformId => typeof p === "string" && isDealPlatform(p))
  const posts = (r.posts && typeof r.posts === "object" ? r.posts : {}) as DealPosts
  return { platforms, posts, confirmed: r.confirmed !== false }
}

const slotLabel = (platform: string, format: string, n: number, of: number) =>
  `${platformDef(platform)?.label ?? platform} ${formatLabel(platform, format, 1)}${of > 1 ? ` ${n}` : ""}`

const delivered = (d: CampaignDeliverable, i: number, legacyPostUrl: string | null | undefined, ugc: boolean) =>
  Boolean(deliverablePostUrl(d, i, legacyPostUrl)) || (ugc && Boolean((d.driveLink ?? "").trim()))

/**
 * The deliverables for a deal: one per required post, tagged with its
 * platform + format. Existing entries keep their links and metrics — matched
 * by platform + format first, then untagged ones (old deals) in order. A
 * surplus entry that already holds a post is kept rather than dropped; it just
 * doesn't count toward the total.
 */
export function deliverablesForDeal(
  existing: unknown,
  deal: Pick<Deal, "platforms" | "posts">,
  legacyPostUrl?: string | null
): CampaignDeliverable[] {
  // The row-level Post URL stands in for deliverable 1 (deliverablePostUrl).
  // Make it that entry's own link first, so it survives the reshuffle.
  const legacy = (legacyPostUrl ?? "").trim()
  const current = getDeliverables({ deliverables: existing }).map((d) => ({ ...d }))
  if (legacy && current.length === 0) current.push({ ...blankDeliverable(1), postUrl: legacy })
  else if (legacy && !(current[0].postUrl ?? "").trim()) current[0].postUrl = legacy
  const used = new Set<number>()
  let maxId = current.reduce((m, d) => Math.max(m, Number(d.id) || 0), 0)
  const take = (match: (d: CampaignDeliverable) => boolean) => {
    const i = current.findIndex((d, idx) => !used.has(idx) && match(d))
    if (i < 0) return null
    used.add(i)
    return current[i]
  }
  const slots: CampaignDeliverable[] = []
  for (const line of dealLines(deal)) {
    for (let n = 1; n <= line.count; n++) {
      const name = slotLabel(line.platform, line.format, n, line.count)
      const prev =
        take((d) => d.platform === line.platform && d.format === line.format) ??
        take((d) => !d.platform)
      slots.push(prev
        ? { ...prev, platform: line.platform, format: line.format, name: prev.platform ? prev.name || name : name }
        : { ...blankDeliverable(++maxId, name), platform: line.platform, format: line.format })
    }
  }
  const surplus = current.filter((d, i) => !used.has(i) && delivered(d, i, null, true))
    .map((d) => ({ ...d, platform: undefined, format: undefined }))
  return [...slots, ...surplus]
}

export type FormatProgress = { platform: DealPlatformId; format: string; required: number; delivered: number }

/** Per-format progress of a deal, counted from its tagged deliverables. */
export function dealProgress(
  deal: Pick<Deal, "platforms" | "posts">,
  paidCollab: unknown,
  ugc: boolean
): { lines: FormatProgress[]; required: number; delivered: number; complete: boolean } {
  const list = getDeliverables(paidCollab)
  const lines = dealLines(deal).map((l) => {
    // Slots carry their own links (see deliverablesForDeal).
    const have = list.filter((d, i) => d.platform === l.platform && d.format === l.format && delivered(d, i, null, ugc)).length
    return { platform: l.platform, format: l.format, required: l.count, delivered: Math.min(have, l.count) }
  })
  const required = lines.reduce((s, l) => s + l.required, 0)
  const done = lines.reduce((s, l) => s + l.delivered, 0)
  return { lines, required, delivered: done, complete: required > 0 && done >= required }
}

/** "Reel 1 of 1 · Stories 1 of 3 · TikTok Video 0 of 1" — the platform is named once it isn't the first. */
export function formatProgressLine(lines: FormatProgress[]): string {
  const first = lines[0]?.platform
  return lines
    .map((l) => {
      const label = formatLabel(l.platform, l.format, l.required)
      const platform = l.platform === first ? "" : `${platformDef(l.platform)?.label ?? l.platform} `
      return `${platform}${label} ${l.delivered} of ${l.required}`
    })
    .join(" · ")
}

export type PlatformStatus = { platform: DealPlatformId; label: string; required: number; delivered: number }

/** Progress per platform, in deal order (INS-042). */
export function platformStatuses(lines: FormatProgress[]): PlatformStatus[] {
  const out: PlatformStatus[] = []
  for (const l of lines) {
    let row = out.find((r) => r.platform === l.platform)
    if (!row) { row = { platform: l.platform, label: platformDef(l.platform)?.label ?? l.platform, required: 0, delivered: 0 }; out.push(row) }
    row.required += l.required
    row.delivered += l.delivered
  }
  return out
}

/** "Posted on Instagram · No post on TikTok yet" — only meaningful with 2+ platforms. */
export function platformStatusLine(rows: PlatformStatus[], ugc = false): string {
  return rows
    .map((r) => {
      if (r.delivered >= r.required) return ugc ? `${r.label}: all content in` : `Posted on ${r.label}`
      if (r.delivered === 0) return ugc ? `No content for ${r.label} yet` : `No post on ${r.label} yet`
      return `${r.label}: ${r.delivered} of ${r.required}`
    })
    .join(" · ")
}

/** A post that fills no deal slot (INS-043): counts toward the post rate, never toward posts required. */
export const isBonusPost = (d: { platform?: string }, dealTagged: boolean) => dealTagged && !d.platform

/** "Bonus post · TikTok" — the platform comes from the link when it shows one. */
export function bonusPostLabel(url: string | null | undefined): string {
  const hint = slotHintForUrl(url)
  return hint ? `Bonus post · ${platformDef(hint.platform)?.label ?? hint.platform}` : "Bonus post"
}

/** What a post link says about its slot: the platform, and the format when the URL shows it. */
export function slotHintForUrl(url: string | null | undefined): { platform: DealPlatformId; format?: string } | null {
  let u: URL
  try { u = new URL(String(url ?? "").trim()) } catch { return null }
  const host = u.hostname.replace(/^www\.|^m\./, "").toLowerCase()
  const path = u.pathname.toLowerCase()
  if (host.endsWith("instagram.com")) {
    return { platform: "instagram", format: path.includes("/stories/") ? "story" : /\/reels?\//.test(path) ? "reel" : undefined }
  }
  if (host.endsWith("tiktok.com")) return { platform: "tiktok", format: "video" }
  if (host.endsWith("youtube.com") || host === "youtu.be") {
    return { platform: "youtube", format: path.startsWith("/shorts/") ? "short" : "video" }
  }
  if (host.endsWith("facebook.com") || host === "fb.watch") {
    return { platform: "facebook", format: path.includes("/stories/") ? "story" : /\/reels?\//.test(path) ? "reel" : undefined }
  }
  return null
}

/**
 * The open deliverable a detected post should fill: same platform + format,
 * then same platform; -1 when the deal has no open slot for it. Older,
 * untagged deals: the first open one.
 */
export function openSlotForPost(
  list: CampaignDeliverable[],
  isOpen: (d: CampaignDeliverable, i: number) => boolean,
  postUrl: string
): number {
  const hint = slotHintForUrl(postUrl)
  const find = (match: (d: CampaignDeliverable) => boolean) => list.findIndex((d, i) => isOpen(d, i) && match(d))
  if (hint && list.some((d) => d.platform)) {
    if (hint.format) {
      const exact = find((d) => d.platform === hint.platform && d.format === hint.format)
      if (exact >= 0) return exact
    }
    // A link that isn't a Story link isn't a Story.
    const samePlatform = find((d) => d.platform === hint.platform && (hint.format === "story" || d.format !== "story"))
    if (samePlatform >= 0) return samePlatform
    // A post on a platform or format the deal doesn't ask for is a bonus post:
    // it never fills another platform's slot.
    return -1
  }
  return find(() => true)
}
