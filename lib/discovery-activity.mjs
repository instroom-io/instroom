import { lookupInstagram, postFields } from "./discovery-posts.mjs"

const pending = new Map()
const fresh = new Map()
export function recentFollowers(id) {
  return fresh.get(id) > Date.now()
}
let pausedUntil = 0
let instroomPausedUntil = 0

export function metaUnavailable() {
  return !process.env.META_INSTAGRAM_ACCESS_TOKEN || Date.now() < pausedUntil
}

function instroomBase() {
  return (process.env.INSTROOM_API_BASE_URL || process.env.NEXT_PUBLIC_INSTROOM_API_BASE_URL || "").trim().replace(/\/+$/, "")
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
  return {
    followers: Number.isSafeInteger(n) && n > 0 ? n : null,
    rate: Number.isFinite(rate) && rate > 0 && rate < 1e6 ? Math.round(rate * 100) / 100 : null,
    views: views > 0 && views <= 2147483647 ? views : null,
  }
}

async function instroomLookup(handle, platform) {
  const user = handle.trim().replace(/^@/, "").toLowerCase()
  if (!/^[\w.]{1,30}$/.test(user) || instroomUnavailable()) return null
  // Same paths as INSTROOM_PROFILE_ENDPOINTS in components/table-sheet/constants.ts.
  const path = platform === "TikTok" ? "/" + user + "/tiktok" : "/v2/" + user + "/instagram"
  const res = await fetch(instroomBase() + path,
    { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20000) })
  if ([401, 402, 403, 429].includes(res.status)) instroomPausedUntil = Date.now() + 60000
  return res.ok ? instroomProfile(await res.json()) : null
}

async function saveProfile(db, row, { followers, rate, views }) {
  const saved = await db.influencer.updateMany({
    where: { id: row.id, handle: row.handle, platform: row.platform, is_draft: false, is_suspended: false },
    data: { follower_count: followers, ...(rate ? { engagement_rate: rate } : {}), ...(views ? { avg_views: views } : {}) },
  })
  if (saved.count) {
    if (fresh.size >= 5000) fresh.delete(fresh.keys().next().value)
    fresh.set(row.id, Date.now() + 15 * 60000)
  }
}

async function check(db, row, followersOnly) {
  if (followersOnly) {
    const profile = await instroomLookup(row.handle, row.platform).catch(() => null)
    if (profile?.followers) await saveProfile(db, row, profile)
    return
  }
  // Meta is only used for the latest-post filter.
  if (metaUnavailable()) return
  let fields
  try {
    const profile = await lookupInstagram(row.handle, process.env.META_INSTAGRAM_ACCESS_TOKEN, true)
    fields = postFields(profile)
  } catch (error) {
    if ([4, 17, 32, 613, 429].includes(error.code)) pausedUntil = Date.now() + 60000
  }
  if (!fields?.last_post_at || fields.last_post_at > new Date()) return
  await db.influencer.updateMany({
    where: { id: row.id, handle: row.handle, posts_checked_at: row.posts_checked_at,
      OR: [{ last_post_at: null }, { last_post_at: { lte: fields.last_post_at } }] },
    data: fields,
  })
}

export function checkActivity(db, row, followersOnly = false) {
  if (followersOnly && recentFollowers(row.id)) return Promise.resolve()
  const key = row.id + (followersOnly ? ":followers" : ":posts")
  if (!pending.has(key)) {
    pending.set(key, check(db, row, followersOnly).finally(() => pending.delete(key)))
  }
  return pending.get(key)
}
