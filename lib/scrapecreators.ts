import "server-only"

// ─── Scrape Creators client for the Post Tracker ─────────────────────────────
// Server-only. Replaces EnsembleData (lib/ensembledata.ts, kept for a revert)
// because EnsembleData bills per post returned; Scrape Creators bills
// 1 credit per request (docs.scrapecreators.com).
//
// Required env var: SCRAPECREATORS_API_KEY. Sent as the `x-api-key` header,
// never logged or returned.
//
// Every function returns a discriminated result rather than throwing, so a
// provider outage degrades the monitor to "no new posts this pass" instead of
// failing the surrounding request. `units` is the credits the provider billed
// (`credits_charged` in the body).

const API_BASE = "https://api.scrapecreators.com"
const TIMEOUT_MS = 60_000
const MAX_ATTEMPTS = 2
const RETRY_BASE_MS = 1000

/** Errors where no connection was made — the request never reached the provider. */
const CONNECT_ERROR_CODES = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "ENETUNREACH",
])
/** Extra, unbilled tries for a connection that failed to open. */
const CONNECT_RETRIES = 3
const CONNECT_RETRY_BASE_MS = 1500

const LOG = "[scrapecreators]"

export type SocialPlatform = "instagram" | "tiktok"

/** Normalised post shape — provider payloads differ per platform. */
export interface SocialPost {
  externalId: string | null
  platform: SocialPlatform
  postUrl: string
  author: string | null
  caption: string | null
  publishedAt: Date | null
  hashtags: string[]
  mentions: string[]
  likeCount: number | null
  commentCount: number | null
  viewCount: number | null
  shareCount: number | null
}

/** `apiCalls` = HTTP attempts; `units` = credits billed (absent when unknown). */
export type ProviderResult<T> =
  | { ok: true; data: T; apiCalls: number; units?: number }
  | { ok: false; error: string; retryable: boolean; apiCalls: number; units?: number }

function getApiKey(): string | undefined {
  return process.env.SCRAPECREATORS_API_KEY
}

export function isScrapeCreatorsConfigured(): boolean {
  return Boolean(getApiKey())
}

/* ── Caption parsing ──────────────────────────────────────────────────────── */

function extractHashtags(caption: string | null | undefined): string[] {
  if (!caption) return []
  return Array.from(new Set((caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.slice(1).toLowerCase())))
}

function extractMentions(caption: string | null | undefined): string[] {
  if (!caption) return []
  // A handle can't end in a dot — "@brand." at the end of a sentence is "brand".
  return Array.from(new Set((caption.match(/@[\p{L}\p{N}_.]+/gu) ?? []).map((t) => t.slice(1).replace(/\.+$/, "").toLowerCase())))
}

/** Bare comparable handle: no leading '@', lowercased, no spaces. */
export function normaliseHandle(handle: string | null | undefined): string {
  return (handle ?? "").replace(/^@/, "").trim().toLowerCase().replace(/\s+/g, "")
}

/* ── Transport ────────────────────────────────────────────────────────────── */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function request<T>(path: string, params: Record<string, string>): Promise<ProviderResult<T>> {
  const key = getApiKey()
  if (!key) {
    console.error(`${LOG} NOT CONFIGURED — SCRAPECREATORS_API_KEY is not set. No request was made.`)
    return { ok: false, error: "Scrape Creators API key is not configured", retryable: false, apiCalls: 0 }
  }

  const url = new URL(`${API_BASE}${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  const query = url.searchParams.toString()

  let apiCalls = 0
  let units: number | undefined
  let connectRetries = 0
  let lastError = "Unknown error calling Scrape Creators"

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    apiCalls++
    const startedAt = Date.now()
    console.log(`${LOG} → ${path}?${query} (attempt ${attempt}/${MAX_ATTEMPTS})`)
    try {
      const res = await fetch(url, {
        headers: { "x-api-key": key, Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      })
      const raw = await res.text()
      let body: Record<string, unknown> | null = null
      try {
        body = JSON.parse(raw) as Record<string, unknown>
      } catch {
        // handled below
      }
      const charged = Number(body?.credits_charged)
      if (Number.isFinite(charged) && charged >= 0) units = (units ?? 0) + charged
      console.log(
        `${LOG} ← ${path} HTTP ${res.status} in ${Date.now() - startedAt}ms` +
          `${Number.isFinite(charged) ? `, ${charged} credit(s), ${body?.credits_remaining} left` : ""}`
      )

      if (res.status >= 500) {
        lastError = `HTTP ${res.status}`
        if (attempt < MAX_ATTEMPTS) {
          await sleep(RETRY_BASE_MS * 2 ** (attempt - 1))
          continue
        }
        return { ok: false, error: lastError, retryable: true, apiCalls, units }
      }

      // 4xx: bad key, out of credits (402), private/missing profile (404). A
      // retry would fail the same way.
      if (!res.ok || !body || body.success === false) {
        const message = str(body?.message) ?? str(body?.error) ?? raw.slice(0, 200) ?? res.statusText
        const error = res.status === 402 ? "Scrape Creators is out of credits" : `HTTP ${res.status}: ${message}`
        console.error(`${LOG} ${path} ${error}`)
        return { ok: false, error, retryable: false, apiCalls, units }
      }
      return { ok: true, data: body as T, apiCalls, units }
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")
      const causeCode = (err as { cause?: { code?: string } })?.cause?.code

      // The connection never opened (seen locally: first connect takes >10 s),
      // so nothing was billed. Retry without using up an attempt.
      if (causeCode && CONNECT_ERROR_CODES.has(causeCode)) {
        apiCalls--
        lastError = `Could not connect to Scrape Creators (${causeCode})`
        if (connectRetries < CONNECT_RETRIES) {
          connectRetries++
          attempt--
          console.warn(`${LOG} ${path} ${lastError} — connection retry ${connectRetries}/${CONNECT_RETRIES}`)
          await sleep(CONNECT_RETRY_BASE_MS * 2 ** (connectRetries - 1))
          continue
        }
        return { ok: false, error: lastError, retryable: true, apiCalls, units }
      }

      lastError = isTimeout ? `Request timed out after ${TIMEOUT_MS}ms` : err instanceof Error ? err.message : lastError
      console.warn(`${LOG} ${path} ${lastError} (attempt ${attempt}/${MAX_ATTEMPTS})`)
      if (attempt < MAX_ATTEMPTS) await sleep(RETRY_BASE_MS * 2 ** (attempt - 1))
    }
  }
  return { ok: false, error: lastError, retryable: true, apiCalls, units }
}

/* ── Payload normalisation ────────────────────────────────────────────────── */

function str(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return String(v)
  return typeof v === "string" && v.trim() ? v.trim() : null
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v)
  return null
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {}
}

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : []
}

/** Unix seconds, unix ms, or ISO string. */
function toDate(v: unknown): Date | null {
  const n = num(v)
  const d = n !== null ? new Date(n > 1e12 ? n : n * 1000) : str(v) ? new Date(str(v)!) : null
  return d && !Number.isNaN(d.getTime()) ? d : null
}

/**
 * One Instagram post. Handles both shapes Scrape Creators returns:
 * feed items (/v2/instagram/user/posts, tagged-posts) and the GraphQL media
 * object of /v1/instagram/post (data.xdt_shortcode_media).
 */
function normaliseInstagram(raw: unknown): SocialPost | null {
  const node = obj(raw)
  const shortcode = str(node.code) ?? str(node.shortcode)
  if (!shortcode) return null

  const firstCaptionEdge = obj(arr(obj(node.edge_media_to_caption).edges)[0])
  const caption = str(obj(node.caption).text) ?? str(node.caption) ?? str(obj(firstCaptionEdge.node).text)

  return {
    externalId: str(node.pk) ?? str(node.id),
    platform: "instagram",
    postUrl: instagramPostUrl(shortcode),
    author: str(obj(node.owner).username) ?? str(obj(node.user).username),
    caption,
    publishedAt: toDate(node.taken_at ?? node.taken_at_timestamp ?? node.created_at),
    hashtags: extractHashtags(caption),
    mentions: extractMentions(caption),
    likeCount: num(node.like_count) ?? num(obj(node.edge_media_preview_like).count),
    commentCount: num(node.comment_count) ?? num(obj(node.edge_media_to_parent_comment).count),
    // play_count is the public Reels play count (docs: "use this as the main play metric").
    viewCount: num(node.play_count) ?? num(node.video_play_count) ?? num(node.ig_play_count) ?? num(node.view_count),
    shareCount: num(node.share_count),
  }
}

function normaliseTikTok(raw: unknown): SocialPost | null {
  const node = obj(raw)
  const externalId = str(node.aweme_id)
  if (!externalId) return null
  const handle = str(obj(node.author).unique_id)
  const caption = str(node.desc)
  const stats = obj(node.statistics)
  return {
    externalId,
    platform: "tiktok",
    postUrl: handle ? `https://www.tiktok.com/@${handle}/video/${externalId}` : `https://www.tiktok.com/video/${externalId}`,
    author: handle,
    caption,
    publishedAt: toDate(node.create_time),
    hashtags: extractHashtags(caption),
    mentions: extractMentions(caption),
    likeCount: num(stats.digg_count),
    commentCount: num(stats.comment_count),
    viewCount: num(stats.play_count),
    shareCount: num(stats.share_count),
  }
}

const newestFirst = (a: SocialPost, b: SocialPost) =>
  (b.publishedAt?.getTime() ?? -Infinity) - (a.publishedAt?.getTime() ?? -Infinity)

/* ── Instagram ────────────────────────────────────────────────────────────── */

/** Canonical link for an Instagram post. /p/ resolves for reels and carousels too. */
export function instagramPostUrl(shortcode: string): string {
  return `https://www.instagram.com/p/${shortcode}/`
}

/** One post worth a details call. Publish time and media come from the details. */
export interface TaggedPostRef {
  shortcode: string
  postUrl: string
  author: string | null
}

/** One feed item, reduced to what brand matching needs. */
interface InstagramFeedItem {
  post: SocialPost
  shortcode: string
  /** Accounts tagged in the photo/video. */
  taggedUsers: string[]
  /** Collab co-authors. */
  coauthors: string[]
}

function usernames(list: unknown, pick: (item: Record<string, unknown>) => unknown): string[] {
  return arr(list).map((x) => normaliseHandle(str(pick(obj(x))))).filter((h) => h.length > 0)
}

/**
 * Newest 12 posts of an Instagram account, by handle — one credit. The feed is
 * not strictly chronological (pinned posts), so callers check every item.
 */
async function fetchInstagramFeed(handle: string): Promise<ProviderResult<InstagramFeedItem[]>> {
  const res = await request<{ items?: unknown[] }>("/v2/instagram/user/posts", { handle: normaliseHandle(handle) })
  if (!res.ok) return res
  const items: InstagramFeedItem[] = []
  for (const raw of arr(res.data.items)) {
    const node = obj(raw)
    const post = normaliseInstagram(node)
    if (!post) continue
    items.push({
      post,
      shortcode: str(node.code)!,
      taggedUsers: usernames(obj(node.usertags).in, (t) => obj(t.user).username),
      coauthors: usernames(node.coauthor_producers, (c) => c.username),
    })
  }
  return { ...res, data: items }
}

/** Numeric Instagram user ids resolved by this process, by handle (ids never change). */
const instagramIdCache = new Map<string, string>()

/** Numeric Instagram user id for a handle (tagged-posts needs it). One credit, unless cached. */
export async function resolveInstagramUserId(handle: string): Promise<ProviderResult<string>> {
  const name = normaliseHandle(handle)
  if (!name) return { ok: false, error: "No Instagram handle given", retryable: false, apiCalls: 0 }
  const cached = instagramIdCache.get(name)
  if (cached) return { ok: true, data: cached, apiCalls: 0, units: 0 }

  const res = await request<{ data?: { user?: { id?: unknown } } }>("/v1/instagram/profile", { handle: name, trim: "true" })
  if (!res.ok) return res
  const userId = str(res.data.data?.user?.id)
  if (!userId) {
    return { ok: false, error: `Instagram handle "@${name}" was not found`, retryable: false, apiCalls: res.apiCalls, units: res.units }
  }
  instagramIdCache.set(name, userId)
  return { ...res, data: userId }
}

/** Posts on the brand's own grid owned by another account (collab posts). One credit. */
export async function fetchBrandCollabPosts(
  brandHandle: string,
  options?: { skip?: Set<string> }
): Promise<ProviderResult<TaggedPostRef[]>> {
  const brand = normaliseHandle(brandHandle)
  const feed = await fetchInstagramFeed(brand)
  if (!feed.ok) return feed
  const refs = feed.data
    .filter((i) => !options?.skip?.has(i.shortcode) && normaliseHandle(i.post.author) && normaliseHandle(i.post.author) !== brand)
    .map((i) => ({ shortcode: i.shortcode, postUrl: i.post.postUrl, author: i.post.author }))
  console.log(`${LOG} @${brand} grid: ${feed.data.length} post(s), ${refs.length} new by other accounts`)
  return { ...feed, data: refs }
}

/** Newest posts on the brand's Tagged tab (10 per credit), by numeric user id. */
export async function fetchBrandTaggedPosts(
  brandUserId: string,
  options?: { skip?: Set<string> }
): Promise<ProviderResult<TaggedPostRef[]>> {
  const res = await request<{ posts?: unknown[] }>("/v1/instagram/user/tagged-posts", { user_id: brandUserId })
  if (!res.ok) return res
  const refs: TaggedPostRef[] = []
  for (const raw of arr(res.data.posts)) {
    const post = normaliseInstagram(raw)
    if (!post || options?.skip?.has(str(obj(raw).code)!)) continue
    refs.push({ shortcode: str(obj(raw).code)!, postUrl: post.postUrl, author: post.author })
  }
  console.log(`${LOG} tagged tab of ${brandUserId}: ${arr(res.data.posts).length} post(s), ${refs.length} new`)
  return { ...res, data: refs }
}

/**
 * Posts on one influencer's own feed that involve the brand: the brand is
 * photo-tagged, a collab co-author, or @mentioned in the caption. Posts before
 * `notBefore` are dropped. One credit.
 */
export async function fetchInfluencerBrandPosts(
  influencerHandle: string,
  brandHandle: string,
  options: { notBefore: Date; skip?: Set<string> }
): Promise<ProviderResult<TaggedPostRef[]>> {
  const brand = normaliseHandle(brandHandle)
  const handle = normaliseHandle(influencerHandle)
  const feed = await fetchInstagramFeed(handle)
  if (!feed.ok) return feed
  const refs = feed.data
    .filter(
      (i) =>
        !options.skip?.has(i.shortcode) &&
        i.post.publishedAt !== null &&
        i.post.publishedAt >= options.notBefore &&
        (i.taggedUsers.includes(brand) || i.coauthors.includes(brand) || i.post.mentions.includes(brand))
    )
    .map((i) => ({ shortcode: i.shortcode, postUrl: i.post.postUrl, author: i.post.author ?? handle }))
  console.log(`${LOG} @${handle} feed: ${feed.data.length} post(s), ${refs.length} new involving @${brand}`)
  return { ...feed, data: refs }
}

/** Search results (hashtag / reels) as refs: shortcode + owner handle. */
function searchRefs(list: unknown, skip?: Set<string>): TaggedPostRef[] {
  const refs: TaggedPostRef[] = []
  for (const raw of arr(list)) {
    const item = obj(raw)
    const code = str(item.shortcode)
    const author = str(obj(item.owner).username)
    if (!code || !author || skip?.has(code)) continue
    refs.push({ shortcode: code, postUrl: instagramPostUrl(code), author })
  }
  return refs
}

/**
 * Instagram posts with a hashtag from the last month — one credit. Google-indexed,
 * so best-effort: recent or low-reach posts can be missing.
 */
export async function searchInstagramHashtag(hashtag: string, options?: { skip?: Set<string> }): Promise<ProviderResult<TaggedPostRef[]>> {
  const tag = hashtag.replace(/^#/, "").trim()
  const res = await request<{ posts?: unknown[] }>("/v1/instagram/search/hashtag", { hashtag: tag, date_posted: "last-month" })
  if (!res.ok) return res
  const refs = searchRefs(res.data.posts, options?.skip)
  console.log(`${LOG} #${tag} search: ${arr(res.data.posts).length} post(s), ${refs.length} new`)
  return { ...res, data: refs }
}

/** Instagram reels matching a keyword from the last month — one credit. Google-indexed, best-effort. */
export async function searchInstagramReels(query: string, options?: { skip?: Set<string> }): Promise<ProviderResult<TaggedPostRef[]>> {
  const res = await request<{ reels?: unknown[] }>("/v2/instagram/reels/search", { query: query.trim(), date_posted: "last-month" })
  if (!res.ok) return res
  const refs = searchRefs(res.data.reels, options?.skip)
  console.log(`${LOG} "${query}" reels search: ${arr(res.data.reels).length} reel(s), ${refs.length} new`)
  return { ...res, data: refs }
}

export type InstagramMediaType = "video" | "carousel" | "image"

export interface InstagramPostMedia {
  type: InstagramMediaType
  /** Source URLs on Instagram's CDN, in slide order. Signed — they expire. */
  items: { url: string; kind: "video" | "image" }[]
}

function mediaItem(node: Record<string, unknown>): { url: string; kind: "video" | "image" } | null {
  const video = node.is_video === true ? str(node.video_url) : null
  if (video) return { url: video, kind: "video" }
  const resources = arr(node.display_resources)
  const image = str(obj(resources[resources.length - 1]).src) ?? str(node.display_url)
  return image ? { url: image, kind: "image" } : null
}

/** GraphQL media object for one post, by shortcode. One credit. */
async function fetchInstagramMediaNode(shortcode: string): Promise<ProviderResult<Record<string, unknown>>> {
  const res = await request<{ data?: { xdt_shortcode_media?: unknown } }>("/v1/instagram/post", {
    url: instagramPostUrl(shortcode),
  })
  if (!res.ok) return res
  const node = res.data.data?.xdt_shortcode_media
  if (!node) return { ok: false, error: "Instagram post not found", retryable: false, apiCalls: res.apiCalls, units: res.units }
  return { ...res, data: obj(node) }
}

/**
 * One Instagram post with publish date, metrics and downloadable media.
 * (XDT)GraphVideo → video, (XDT)GraphSidecar → carousel, else image.
 */
export async function fetchInstagramPostDetails(
  shortcode: string
): Promise<ProviderResult<{ post: SocialPost; media: InstagramPostMedia }>> {
  const res = await fetchInstagramMediaNode(shortcode)
  if (!res.ok) return res
  const node = res.data
  const post = normaliseInstagram(node)
  if (!post) return { ok: false, error: "Instagram post not found", retryable: false, apiCalls: res.apiCalls, units: res.units }

  const typename = str(node.__typename) ?? ""
  const slides = arr(obj(node.edge_sidecar_to_children).edges)
  const media: InstagramPostMedia =
    typename.endsWith("Sidecar") && slides.length
      ? {
          type: "carousel",
          items: slides.map((e) => mediaItem(obj(obj(e).node))).filter((m): m is NonNullable<typeof m> => m !== null),
        }
      : (() => {
          const item = mediaItem(node)
          return { type: typename.endsWith("Video") || node.is_video === true ? "video" : "image", items: item ? [item] : [] }
        })()
  return { ...res, data: { post, media } }
}

/* ── TikTok ───────────────────────────────────────────────────────────────── */

/** One TikTok video, with what's needed to archive it. */
export interface TikTokVideo {
  post: SocialPost
  /** Author's region code (e.g. "NL"), when TikTok reports one. */
  region: string | null
  /** Downloadable video URLs, best first. Signed CDN links — they expire. */
  videoUrls: string[]
}

function toTikTokVideos(list: unknown[]): TikTokVideo[] {
  const videos: TikTokVideo[] = []
  for (const item of list) {
    const aweme = obj(obj(item).aweme_info ?? item)
    const post = normaliseTikTok(aweme)
    if (!post) continue
    const urls = arr(obj(obj(aweme.video).play_addr).url_list)
    videos.push({
      post,
      region: str(aweme.region) ?? str(obj(aweme.author).region),
      // url_list[2] is the API host (what the n8n flow downloaded); CDNs after.
      videoUrls: [urls[2], urls[0], urls[1]].filter((u): u is string => typeof u === "string" && u.length > 0),
    })
  }
  return videos.sort((a, b) => newestFirst(a.post, b.post))
}

/** One TikTok video by its link, with fresh download URLs — one credit. */
export async function fetchTikTokVideo(url: string): Promise<ProviderResult<TikTokVideo>> {
  const res = await request<{ aweme_detail?: unknown }>("/v2/tiktok/video", { url })
  if (!res.ok) return res
  const video = toTikTokVideos([res.data.aweme_detail])[0]
  return video ? { ...res, data: video } : { ok: false, error: "TikTok post not found", retryable: false, apiCalls: res.apiCalls, units: res.units }
}

/** Scrape Creators' `date_posted` buckets, smallest that covers `days`. */
function tiktokDatePosted(days: number): string {
  if (days <= 1) return "yesterday"
  if (days <= 7) return "this-week"
  if (days <= 31) return "this-month"
  return "last-3-months"
}

/**
 * TikTok videos matching a keyword, newest first — one credit for the first
 * page (~30 videos). The search is fuzzy (no exact-match option), so callers
 * keep only videos by tracked influencers.
 */
export async function searchTikTokByKeyword(
  keyword: string,
  options?: { periodDays?: number }
): Promise<ProviderResult<TikTokVideo[]>> {
  const query = keyword.trim().replace(/^[#@]+/, "")
  if (!query) return { ok: false, error: "No TikTok keyword given", retryable: false, apiCalls: 0 }
  const res = await request<{ search_item_list?: unknown[] }>("/v1/tiktok/search/keyword", {
    query,
    date_posted: tiktokDatePosted(options?.periodDays ?? 7),
    sort_by: "date-posted",
  })
  if (!res.ok) return res
  const videos = toTikTokVideos(arr(res.data.search_item_list))
  console.log(`${LOG} TikTok keyword "${query}": ${videos.length} video(s)`)
  return { ...res, data: videos }
}

/** One TikTok account's newest videos (~10), newest first — one credit. */
export async function fetchTikTokUserVideos(handle: string): Promise<ProviderResult<TikTokVideo[]>> {
  const name = normaliseHandle(handle)
  if (!name) return { ok: false, error: "No TikTok handle given", retryable: false, apiCalls: 0 }
  const res = await request<{ aweme_list?: unknown[] }>("/v3/tiktok/profile/videos", { handle: name, sort_by: "latest" })
  if (!res.ok) return res
  return { ...res, data: toTikTokVideos(arr(res.data.aweme_list)) }
}

/* ── Account feed (per-influencer monitor) ────────────────────────────────── */

/**
 * Recent posts published BY one account, newest first, within `notBefore`.
 * Account-scoped, so it can never return another account's post. One credit.
 */
export async function fetchAccountPosts(
  platform: SocialPlatform,
  handle: string,
  limit = 10,
  options?: { notBefore?: Date | null }
): Promise<ProviderResult<SocialPost[]>> {
  if (!normaliseHandle(handle)) return { ok: true, data: [], apiCalls: 0 }
  const res =
    platform === "instagram"
      ? await fetchInstagramFeed(handle).then((r) => (r.ok ? { ...r, data: r.data.map((i) => i.post) } : r))
      : await fetchTikTokUserVideos(handle).then((r) => (r.ok ? { ...r, data: r.data.map((v) => v.post) } : r))
  if (!res.ok) return res
  const notBefore = options?.notBefore ?? null
  const posts = res.data
    .filter((p) => !notBefore || (p.publishedAt !== null && p.publishedAt >= notBefore))
    .sort(newestFirst)
    .slice(0, limit)
  return { ...res, data: posts }
}

/* ── Single post by URL ───────────────────────────────────────────────────── */

/** Which platform a post link belongs to, and the id the provider needs. */
export function parsePostUrl(
  url: string
): { platform: "instagram"; code: string } | { platform: "tiktok"; url: string } | null {
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return null
  }
  const host = u.hostname.replace(/^www\./, "").toLowerCase()
  if (host === "instagram.com" || host.endsWith(".instagram.com")) {
    // /p/<code>/, /reel/<code>/, /reels/<code>/, /tv/<code>/, optionally after /<username>/.
    const m = u.pathname.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)
    return m ? { platform: "instagram", code: m[1] } : null
  }
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) return { platform: "tiktok", url: u.toString() }
  return null
}

/**
 * Likes, comments and views for ONE post, by its link — one credit. A metric
 * the provider omits is null, never 0, so the caller keeps the stored value.
 */
export async function fetchPostByUrl(url: string): Promise<ProviderResult<SocialPost>> {
  const target = parsePostUrl(url)
  if (!target) return { ok: false, error: "Not an Instagram or TikTok post link", retryable: false, apiCalls: 0 }

  if (target.platform === "instagram") {
    const res = await fetchInstagramMediaNode(target.code)
    if (!res.ok) return res
    const post = normaliseInstagram(res.data)
    return post ? { ...res, data: post } : { ok: false, error: "Instagram post not found", retryable: false, apiCalls: res.apiCalls, units: res.units }
  }

  const res = await request<{ aweme_detail?: unknown }>("/v2/tiktok/video", { url: target.url })
  if (!res.ok) return res
  const post = normaliseTikTok(res.data.aweme_detail)
  return post ? { ...res, data: post } : { ok: false, error: "TikTok post not found", retryable: false, apiCalls: res.apiCalls, units: res.units }
}
