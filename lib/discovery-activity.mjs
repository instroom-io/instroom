import { lookupInstagram, postFields } from "./discovery-posts.mjs"

const pending = new Map()
const fresh = new Map()
export function recentFollowers(id) {
  return fresh.get(id) > Date.now()
}
let pausedUntil = 0

export function metaUnavailable() {
  return !process.env.META_INSTAGRAM_ACCESS_TOKEN || Date.now() < pausedUntil
}

async function check(db, row, followersOnly) {
  const token = process.env.META_INSTAGRAM_ACCESS_TOKEN
  let fields
  if (!metaUnavailable()) {
    try {
      const profile = await lookupInstagram(row.handle, token, followersOnly ? "followers" : true)
      fields = postFields(profile)
      if (Number.isSafeInteger(profile.followers_count) && profile.followers_count >= 0) {
        const saved = await db.influencer.updateMany({
          where: { id: row.id, handle: row.handle, platform: "Instagram", is_draft: false, is_suspended: false },
          data: { follower_count: profile.followers_count },
        })
        if (saved.count) {
          if (fresh.size >= 5000) fresh.delete(fresh.keys().next().value)
          fresh.set(row.id, Date.now() + 15 * 60000)
        }
      }
    } catch (error) {
      if ([4, 17, 32, 613, 429].includes(error.code)) pausedUntil = Date.now() + 60000
    }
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
