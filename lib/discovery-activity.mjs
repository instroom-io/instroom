import { discoveryFields, lookupInstagram, metaUsage, postFields } from "./discovery-posts.mjs"
import { isStoredAvatarUrl, persistAvatarUrl } from "./avatar-storage.mjs"
import { creatorId, healthOf, resting, sameAccount, saveHealth, trusted } from "./creator-health.mjs"
import { claim, release, waitForOthers } from "./discovery-lease.mjs"
import { STATS_FRESH_MS } from "./discovery-config.mjs"

const pending = new Map()
// Runs at most `max` at once; the rest wait their turn.
function limiter(max) {
  let running = 0
  const queue = []
  const run = async fn => {
    if (running >= max) await new Promise(resolve => queue.push(resolve))
    else running++
    try {
      return await fn()
    } finally {
      // Hand the slot straight to the next one waiting.
      if (queue.length) queue.shift()()
      else running--
    }
  }
  run.waiting = () => queue.length
  return run
}
// Stats lookups at once in this process, across all searches. Post checks have their own limits (10 at once per page, Meta's pause).
export const MAX_RUNNING = 60
const statsSlot = limiter(MAX_RUNNING)
// shortcut: past this many waiting, a lookup is skipped and the creator stays due; only reached under extreme load.
const MAX_WAITING = 300
// The database pool is small (5 in .env): saves take 2 connections at most, so searches always have some.
const saveSlot = limiter(2)
const photoSlot = limiter(6)
// A creator whose (paid) lookup just failed isn't looked up again by the page's follow-up requests.
const FAILED_RETRY_MS = 30000
const failedUntil = new Map()
function markFailed(key) {
  if (failedUntil.size >= 5000) failedUntil.delete(failedUntil.keys().next().value)
  failedUntil.set(key, Date.now() + FAILED_RETRY_MS)
}
// The Instroom API is preferred for engagement and views, so a creator saved from Meta alone is due for it again after an hour.
const STATS_RETRY_MS = 3600000
let pausedUntil = 0
let instroomPausedUntil = 0
// An API that fails or times out this often in a row is left alone for a minute.
const MAX_FAILURES = 10
let instroomFailures = 0
let metaFailures = 0

export function metaUnavailable() {
  return !process.env.META_INSTAGRAM_ACCESS_TOKEN || Date.now() < pausedUntil
}

function instroomBase() {
  return (process.env.INSTROOM_API_BASE_URL || process.env.NEXT_PUBLIC_INSTROOM_API_BASE_URL || "").trim().replace(/\/+$/, "")
}

// Discovery stops Instagram lookups while fewer than this many monthly calls are left (overage not counted),
// so it never pushes the API into paid overage and leaves room for the extension.
export const INSTAGRAM_RESERVE = 10000
let allowance = null
let allowanceAt = 0
// shortcut: re-read every 10 minutes, so a burst of searches can dip a little below the reserve.
export function allowanceLeft() {
  if (!allowance || Date.now() - allowanceAt > 600000) {
    allowanceAt = Date.now()
    // Unknown usage (API or its Redis down) counts as none left: the API doesn't enforce its cap then.
    allowance = fetch(instroomBase() + "/api/usage", { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5000) })
      .then(res => res.ok ? res.json() : null).then(body => Number.isFinite(body?.remaining) ? body.remaining : 0).catch(() => 0)
  }
  return allowance
}

export function instroomUnavailable() {
  return !instroomBase().startsWith("https://") || Date.now() < instroomPausedUntil
}

// Same fields the Influencers table reads; 0 followers means the lookup found nothing.
export function instroomProfile(body) {
  const d = body?.data || body?.user || body
  const n = Number(d?.followers ?? d?.follower_count)
  const rate = Number(String(d?.engagement_rate ?? "").trim().replace(/%$/, "") || NaN)
  // Views come as 1234, "1,234" or "12.5K".
  const m = String(d?.avg_video_views ?? d?.avg_views ?? "").replace(/,/g, "").trim().match(/^(\d+(?:\.\d+)?)\s*([km]?)$/i)
  const views = m ? Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6 }[m[2].toLowerCase()] || 1)) : NaN
  // Saved photo links expire, so each stats refresh also saves a fresh one.
  const photo = [d?.photo, d?.avatar, d?.profile_picture_url, d?.profile_pic_url]
    .find(v => typeof v === "string" && /^https:\/\/[^\s/]+\//i.test(v)) || null
  return {
    photo,
    followers: Number.isSafeInteger(n) && n > 0 ? n : null,
    rate: Number.isFinite(rate) && rate > 0 && rate < 1e6 ? Math.round(rate * 100) / 100 : null,
    views: views > 0 && views <= 2147483647 ? views : null,
  }
}

async function instroomLookup(handle, platform) {
  const user = handle.trim().replace(/^@/, "").toLowerCase()
  if (!/^[\w.]{1,30}$/.test(user) || instroomUnavailable()) return null
  // Same paths as INSTROOM_PROFILE_ENDPOINTS in components/table-sheet/constants.ts.
  // Saved platforms vary in case ("TikTok", "tiktok").
  const tiktok = /^tiktok$/i.test(platform)
  // TikTok uses another provider; only Instagram lookups spend the monthly RapidAPI calls.
  if (!tiktok && (await allowanceLeft()) < INSTAGRAM_RESERVE) return null
  const path = tiktok ? "/" + user + "/tiktok" : "/v2/" + user + "/instagram"
  const res = await fetch(instroomBase() + path,
    { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20000) }).catch(() => null)
  // It answers 502 for an account problem too and names the real cause in the text (see describeLookupFailure in
  // components/table-sheet/utils.ts): 404 = no such account, 401/403 = private or restricted, 429 = rate limit.
  const detail = res?.status >= 500 ? await res.text().catch(() => "") : ""
  const upstream = Number(/status code (\d{3})/i.exec(detail)?.[1])
  const refused = [401, 403].includes(upstream)
  const missing = res?.status === 404 || upstream === 404
  // Many of these at once is the API's problem, not the accounts': then it's a failure like any other.
  const reliable = (missing || refused) && trusted(platform, false)
  instroomFailures = !res || (res.status >= 500 && !(missing && reliable)) ? instroomFailures + 1 : 0
  if (instroomFailures >= MAX_FAILURES) {
    instroomFailures = 0
    instroomPausedUntil = Date.now() + 60000
  }
  if (!res) return null
  // Wait as long as it asks (1 minute to 1 hour).
  if ([401, 402, 403, 429].includes(res.status) || upstream === 429)
    instroomPausedUntil = Date.now() + Math.min(Math.max(Number(res.headers.get("retry-after")) || 0, 60), 3600) * 1000
  // missing or restricted = checked, nothing to save; unsure = that too, but look again soon; null = no answer.
  if (missing || refused) return { missing, restricted: refused, reliable, unsure: !!upstream && !reliable }
  // TikTok's way of saying "no such account", but an outage reads the same: noted, and tried again later.
  if (tiktok && /failed to fetch data from .+ api/i.test(detail)) return { missing: true, unsure: true, reliable: trusted(platform, false) }
  if (!res.ok) return null
  const body = await res.json()
  if (tiktok && (body?.data || body?.user || body)?.username === "Not Available") {
    const reliable = trusted(platform, false)
    return { missing: true, reliable, unsure: !reliable }
  }
  // A 200 without followers is a failed scrape, not a missing profile: retry later.
  const profile = instroomProfile(body)
  if (!profile.followers) return null
  trusted(platform, true)
  return profile
}

// Photos are stored after the numbers are saved, so no search waits for a download and upload.
// The photo file is stored (permanent link) instead of the expiring CDN link, and only once:
// a creator that already has a stored photo keeps it.
// shortcut: a stored photo isn't replaced when the creator changes their picture; re-store monthly if that matters.
const photoJobs = new Map()
// The photo being stored for a creator right now, if any: resolves to its link, or null.
export const photoJob = id => photoJobs.get(id)
function storePhoto(db, row, photo) {
  if (!photo || photoJobs.has(row.id) || photoSlot.waiting() >= MAX_WAITING) return
  if (row.profile_image_url && isStoredAvatarUrl(row.profile_image_url)) return
  photoJobs.set(row.id, photoSlot(async () => {
    const current = await db.influencer.findUnique({ where: { id: row.id }, select: { profile_image_url: true } })
    if (!current || (current.profile_image_url && isStoredAvatarUrl(current.profile_image_url))) return null
    const link = (await persistAvatarUrl(photo, row.id)) || photo
    const saved = await saveSlot(() => db.influencer.updateMany({
      where: { id: row.id, handle: row.handle, profile_image_url: current.profile_image_url, is_draft: false, is_suspended: false },
      data: { profile_image_url: link },
    }))
    return saved.count ? link : null
  }).catch(() => null).finally(() => photoJobs.delete(row.id)))
}

// Everything still being saved after the answers are in. Keep the instance (or script) alive until it resolves.
const releasing = new Set()
export async function finishing() {
  while (releasing.size || photoJobs.size) await Promise.allSettled([...releasing, ...photoJobs.values()])
}

// `started` is when the lookup began: an answer older than what is saved by now is dropped.
// Leave checkedAt out when only Meta answered a post check: engagement and views weren't checked.
function saveProfile(db, row, started, { followers, rate, views }, checkedAt, extra) {
  return saveSlot(() => db.influencer.updateMany({
    where: { id: row.id, handle: row.handle, is_draft: false, is_suspended: false,
      OR: [{ stats_checked_at: null }, { stats_checked_at: { lte: started } }] },
    data: { follower_count: followers, ...(checkedAt ? { stats_checked_at: checkedAt } : {}), ...(rate ? { engagement_rate: rate } : {}),
      ...(views ? { avg_views: views } : {}), ...extra },
  }))
}

// Never replaces a newer post, and never clears one: no posts found only counts as checked. False when the saved post was newer.
async function savePosts(db, row, fields) {
  if (!fields.posts_checked_at || fields.last_post_at > new Date()) return
  const found = fields.last_post_at
  const saved = await saveSlot(() => db.influencer.updateMany({
    where: { id: row.id, handle: row.handle, ...(row.posts_checked_at === undefined ? {} : { posts_checked_at: row.posts_checked_at }),
      ...(found ? { OR: [{ last_post_at: null }, { last_post_at: { lte: found } }] } : {}) },
    data: found ? fields : { posts_checked_at: fields.posts_checked_at },
  }))
  return !(found && saved?.count === 0)
}

// One Meta business_discovery call (free, rate-limited). Pauses Meta on rate limits or at 80% usage.
// Returns the profile, or { failed: true } when Meta answered that it has nothing (personal account, renamed),
// or { failed: false } when the check didn't happen (rate limit, expired token, timeout): that must never count as checked.
const RATE_LIMITS = [4, 17, 32, 613, 429]
const TOKEN_ERRORS = [10, 102, 190, 200, 401, 403]
export async function metaLookup(handle, mode) {
  try {
    const profile = await lookupInstagram(handle, process.env.META_INSTAGRAM_ACCESS_TOKEN, mode)
    metaFailures = 0
    return profile
  } catch (error) {
    if (error.nothing) {
      metaFailures = 0
      return { failed: true }
    }
    if (RATE_LIMITS.includes(error.code) || ++metaFailures >= MAX_FAILURES) {
      metaFailures = 0
      pausedUntil = Date.now() + 60000
    }
    // Every creator would fail the same way until the token is replaced.
    if (TOKEN_ERRORS.includes(error.code)) {
      pausedUntil = Date.now() + 10 * 60000
      console.error("[discovery] Meta refused the access token, code", error.code)
    }
    return { failed: false }
  } finally {
    if (metaUsage() >= 80) pausedUntil = Date.now() + 10 * 60000
  }
}

// Meta's followers and photo for an Instagram profile, or null.
export function metaFollowers(profile) {
  const followers = profile?.followers_count
  if (!Number.isSafeInteger(followers) || followers <= 0) return null
  const photo = typeof profile.profile_picture_url === "string" && /^https:\/\/[^\s/]+\//i.test(profile.profile_picture_url) ? profile.profile_picture_url : null
  return { followers, photo }
}

// Engagement and views worked out from Meta's latest 12 posts. Kept in their own columns; Discovery shows them when the Instroom ones are empty.
function metaStats(profile) {
  const { discovery_engagement, discovery_views, engagement_posts, viewed_videos } = discoveryFields(profile)
  return { ...(discovery_engagement == null ? {} : { discovery_engagement, engagement_posts }),
    ...(discovery_views == null ? {} : { discovery_views, viewed_videos }) }
}

// Resolves to false when neither API answered (not when the Instroom API is paused), and to "later" when only Meta did.
async function checkStats(db, row, health) {
  const started = new Date()
  // Instroom API first; Meta (free, Instagram only) fills in when it can't answer or has no engagement or views.
  const profile = await instroomLookup(row.handle, row.platform).catch(() => null)
  // Usernames change hands, and only Meta gives ids: ask it (free) whenever there is a saved id to compare with.
  const prove = profile?.followers && (health?.platform_creator_id || sameAccount(health, null) === "unproven")
  const found = (prove || !(profile?.rate && profile.views)) && !/^tiktok$/i.test(row.platform) && !metaUnavailable() ? await metaLookup(row.handle) : null
  const meta = metaFollowers(found)
  const answer = profile?.followers ? profile : meta
  if (!answer) {
    const waits = !!profile && await saveSlot(() => saveHealth(db, row.id, health, !profile.reliable ? "doubtful" : profile.restricted ? "private" : "missing"))
    // An account that waits for its next check isn't a failed lookup, which would keep it out of the background job for a week.
    if (profile?.unsure) return waits || instroomUnavailable()
    if (profile) await saveSlot(() => db.influencer.updateMany({ where: { id: row.id }, data: { stats_checked_at: new Date() } }))
    return !!profile || instroomUnavailable()
  }
  const platformId = creatorId(found)
  const same = sameAccount(health, platformId)
  // Someone else's numbers aren't saved, but they count as checked, or every search would pay for them again.
  if (same !== "yes") {
    await saveSlot(() => db.influencer.updateMany({ where: { id: row.id }, data: { stats_checked_at: new Date() } }))
    return void await saveSlot(() => saveHealth(db, row.id, health, same === "no" ? "reused" : "unproven"))
  }
  await saveProfile(db, row, started, answer, profile && !profile.unsure ? new Date() : new Date(Date.now() - STATS_FRESH_MS + STATS_RETRY_MS), meta ? metaStats(found) : {})
  // The same Meta answer holds the latest post, which spares the Last post filter a call.
  if (meta) await savePosts(db, row, postFields(found))
  await saveSlot(() => saveHealth(db, row.id, health, "ok", { platformId, postsVerified: !!meta && !!postFields(found).posts_checked_at }))
  storePhoto(db, row, answer.photo)
  // Due again within the hour, for searches; the background job must not pay for that every time.
  if (!profile && !instroomUnavailable()) return "later"
}

// Resolves to false when Meta didn't answer, and to "later" when the saved post is newer than anything it has.
async function checkPosts(db, row, health) {
  if (metaUnavailable()) return
  const started = new Date()
  const profile = await metaLookup(row.handle, true)
  // Not a business account, or renamed: won't fix itself, so it counts as checked.
  if (profile.failed) {
    await savePosts(db, row, { posts_checked_at: new Date() })
    return void await saveSlot(() => saveHealth(db, row.id, health, "unlisted"))
  }
  if (!profile.username) return metaUnavailable()
  const platformId = creatorId(profile)
  // Not proven to be the same account: its posts and numbers aren't saved as this creator's.
  const same = sameAccount(health, platformId)
  if (same !== "yes") {
    await savePosts(db, row, { posts_checked_at: new Date() })
    return void await saveSlot(() => saveHealth(db, row.id, health, same === "no" ? "reused" : "unproven"))
  }
  // An answer without posts counts as checked too.
  const saved = await savePosts(db, row, { posts_checked_at: new Date(), ...postFields(profile) })
  const meta = metaFollowers(profile)
  if (meta) {
    await saveProfile(db, row, started, meta)
    storePhoto(db, row, meta.photo)
  }
  await saveSlot(() => saveHealth(db, row.id, health, "ok", { platformId, postsVerified: !!postFields(profile).posts_checked_at }))
  // Their newest post was removed, so they stay due: the background job must not pick them every run.
  if (!saved) return "later"
}

/**
 * Looks up creators, once each however many searches or server instances ask. One promise per row.
 * Stats younger than `maxAge` are left alone.
 * @param {any} db
 * @param {any[]} rows
 * @returns {Promise<unknown>[]}
 */
export function startRefresh(db, rows, followersOnly = false, maxAge = STATS_FRESH_MS) {
  const kind = followersOnly ? "stats:" : "posts:"
  const field = followersOnly ? "stats_checked_at" : "posts_checked_at"
  if (!followersOnly && metaUnavailable()) return rows.map(() => Promise.resolve())
  const todo = rows.filter(row => !pending.has(kind + row.id) && !(failedUntil.get(kind + row.id) > Date.now()) &&
    (!followersOnly || (!(row.stats_checked_at > new Date(Date.now() - maxAge)) && statsSlot.waiting() < MAX_WAITING)))
  if (todo.length) {
    const failed = []
    const claimed = claim(db, todo.map(row => kind + row.id)).then(async c => {
      // Another instance may have saved some of these between our search and the claim.
      const mine = todo.filter(row => c.mine.has(kind + row.id)).map(row => row.id)
      const [now, health] = await Promise.all([c.held && mine.length ? db.influencer.findMany({
        where: { id: { in: mine } }, select: { id: true, [field]: true },
      }).catch(() => []) : [], healthOf(db, mine)])
      const done = new Set(todo.filter(row => now.find(n => n.id === row.id)?.[field] > (row[field] ?? 0)).map(row => row.id))
      return { ...c, done, health, others: c.busy.size ? waitForOthers(db, c.busy) : null }
    })
    const jobs = todo.map(row => {
      const key = kind + row.id
      const job = claimed.then(c => {
        if (c.busy.has(key)) return c.others
        if (!c.mine.has(key) || c.done.has(row.id)) return
        if (!c.health) return
        const health = c.health.get(row.id)
        // Paid lookups wait for the account's next check; Meta's are free and may show that it is back.
        if (followersOnly && resting(health)) return
        return followersOnly ? statsSlot(() => checkStats(db, row, health)) : checkPosts(db, row, health)
      }).then(ok => {
        if (ok === false) markFailed(key)
        if (ok === false || ok === "later") failed.push(key)
        else failedUntil.delete(key)
      }, error => {
        if (followersOnly) markFailed(key)
        failed.push(key)
        throw error
      }).finally(() => pending.delete(key))
      pending.set(key, job)
      return job
    })
    const ended = Promise.allSettled(jobs).then(() => claimed).then(c => release(db, c, failed)).finally(() => releasing.delete(ended))
    releasing.add(ended)
  }
  return rows.map(row => pending.get(kind + row.id) ?? Promise.resolve())
}

export const checkActivity = (db, row, followersOnly = false) => startRefresh(db, [row], followersOnly)[0]
