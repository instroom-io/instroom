import { discoveryFields, lookupInstagram, metaUsage, postFields } from "./discovery-posts.mjs"
import { isStoredAvatarUrl, persistAvatarUrl } from "./avatar-storage.mjs"

const pending = new Map()
// Latest posts stay fresh for a day (the Last post filter needs current dates).
// Followers, engagement, views and photo come from one Instroom call, renewed every 3 days (background or search):
// each Instagram lookup costs 2 of the Instroom API's monthly RapidAPI calls, shared with the Chrome extension.
export const POSTS_FRESH_MS = 24 * 3600000
export const STATS_FRESH_MS = 3 * 86400000
export const SEARCH_STATS_FRESH_MS = STATS_FRESH_MS
// The Instroom API is preferred for engagement and views, so a creator saved from Meta alone is due for it again after an hour.
const STATS_RETRY_MS = 3600000
export function statsFresh(row) {
  return row.stats_checked_at > new Date(Date.now() - SEARCH_STATS_FRESH_MS)
}
let pausedUntil = 0
let instroomPausedUntil = 0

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
    { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20000) })
  if ([401, 402, 403, 429].includes(res.status)) instroomPausedUntil = Date.now() + 60000
  // {} = no such profile (checked, nothing to save); null = try again later.
  if (res.status === 404) return {}
  if (!res.ok) return null
  // A 200 without followers is a failed scrape, not a missing profile: retry later.
  const profile = instroomProfile(await res.json())
  return profile.followers ? profile : null
}

// The photo file is stored (permanent link) instead of the expiring CDN link, and only once:
// a creator that already has a stored photo keeps it.
// shortcut: a stored photo isn't replaced when the creator changes their picture; re-store monthly if that matters.
async function photoToSave(db, row, photo) {
  if (!photo) return null
  const current = await db.influencer.findUnique({ where: { id: row.id }, select: { profile_image_url: true } })
  if (current?.profile_image_url && isStoredAvatarUrl(current.profile_image_url)) return null
  return (await persistAvatarUrl(photo, row.id)) || photo
}

// statsAt marks engagement and views as checked; leave it out when only Meta answered.
async function saveProfile(db, row, { followers, rate, views, photo }, statsAt) {
  const image = await photoToSave(db, row, photo)
  await db.influencer.updateMany({
    where: { id: row.id, handle: row.handle, platform: row.platform, is_draft: false, is_suspended: false },
    data: { follower_count: followers, ...(statsAt ? { stats_checked_at: statsAt } : {}), ...(rate ? { engagement_rate: rate } : {}),
      ...(views ? { avg_views: views } : {}), ...(image ? { profile_image_url: image } : {}) },
  })
}

// One Meta business_discovery call (free, rate-limited). Pauses Meta on rate limits or at 80% usage.
// Returns the profile, or null with `failed` set when Meta answered but has nothing (personal account, renamed).
export async function metaLookup(handle, mode) {
  try {
    return await lookupInstagram(handle, process.env.META_INSTAGRAM_ACCESS_TOKEN, mode)
  } catch (error) {
    if ([4, 17, 32, 613, 429].includes(error.code)) pausedUntil = Date.now() + 60000
    return { failed: typeof error.code === "number" && ![4, 17, 32, 613, 429].includes(error.code) }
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
async function saveMetaStats(db, row, profile) {
  const { discovery_engagement, discovery_views, engagement_posts, viewed_videos } = discoveryFields(profile)
  await db.influencer.updateMany({
    where: { id: row.id, handle: row.handle, platform: row.platform },
    data: { ...(discovery_engagement == null ? {} : { discovery_engagement, engagement_posts }),
      ...(discovery_views == null ? {} : { discovery_views, viewed_videos }) },
  })
}

async function check(db, row, followersOnly) {
  if (followersOnly) {
    // Instroom API first; Meta (free, Instagram only) fills in when it can't answer or has no engagement or views.
    const profile = await instroomLookup(row.handle, row.platform).catch(() => null)
    if (profile?.followers) await saveProfile(db, row, profile, new Date())
    if (profile?.rate && profile.views) return
    if (!/^tiktok$/i.test(row.platform) && !metaUnavailable()) {
      const found = await metaLookup(row.handle)
      const meta = metaFollowers(found)
      if (meta) {
        await saveMetaStats(db, row, found)
        if (!profile?.followers) await saveProfile(db, row, meta, profile ? new Date() : new Date(Date.now() - STATS_FRESH_MS + STATS_RETRY_MS))
        return
      }
    }
    if (profile && !profile.followers) await db.influencer.updateMany({ where: { id: row.id }, data: { stats_checked_at: new Date() } })
    return
  }
  if (metaUnavailable()) return
  const profile = await metaLookup(row.handle, true)
  // Other Meta errors (not a business account, renamed) won't fix themselves: mark as checked.
  const fields = profile?.failed ? { posts_checked_at: new Date() } : profile?.username ? postFields(profile) : undefined
  const meta = metaFollowers(profile)
  if (meta) await saveProfile(db, row, meta)
  if (fields && !fields.last_post_at) {
    await db.influencer.updateMany({ where: { id: row.id, posts_checked_at: row.posts_checked_at }, data: { posts_checked_at: new Date() } })
    return
  }
  if (!fields?.last_post_at || fields.last_post_at > new Date()) return
  await db.influencer.updateMany({
    where: { id: row.id, handle: row.handle, posts_checked_at: row.posts_checked_at,
      OR: [{ last_post_at: null }, { last_post_at: { lte: fields.last_post_at } }] },
    data: fields,
  })
}

export function checkActivity(db, row, followersOnly = false) {
  if (followersOnly && statsFresh(row)) return Promise.resolve()
  const key = row.id + (followersOnly ? ":followers" : ":posts")
  if (!pending.has(key)) {
    pending.set(key, check(db, row, followersOnly).finally(() => pending.delete(key)))
  }
  return pending.get(key)
}
