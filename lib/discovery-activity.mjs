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

// Same field the Influencers table reads; 0 means the lookup found nothing.
export function instroomFollowerCount(body) {
  const d = body?.data || body?.user || body
  const n = Number(d?.followers ?? d?.follower_count)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

async function instroomFollowers(handle) {
  const user = handle.trim().replace(/^@/, "").toLowerCase()
  if (!/^[\w.]{1,30}$/.test(user) || instroomUnavailable()) return null
  const res = await fetch(instroomBase() + "/v2/" + user + "/instagram",
    { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20000) })
  if ([401, 402, 403, 429].includes(res.status)) instroomPausedUntil = Date.now() + 60000
  return res.ok ? instroomFollowerCount(await res.json()) : null
}

async function saveFollowers(db, row, count) {
  const saved = await db.influencer.updateMany({
    where: { id: row.id, handle: row.handle, platform: "Instagram", is_draft: false, is_suspended: false },
    data: { follower_count: count },
  })
  if (saved.count) {
    if (fresh.size >= 5000) fresh.delete(fresh.keys().next().value)
    fresh.set(row.id, Date.now() + 15 * 60000)
  }
}

async function check(db, row, followersOnly) {
  if (followersOnly) {
    const count = await instroomFollowers(row.handle).catch(() => null)
    if (count) await saveFollowers(db, row, count)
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
