import { creatorId, healthOf, REACHABLE, sameAccount } from "./creator-health.mjs"
import { persistAvatarUrl } from "./avatar-storage.mjs"
import { allowanceLeft, INSTAGRAM_RESERVE, metaFollowers, metaLookup, metaUnavailable, photoJob } from "./discovery-activity.mjs"
const pending = new Map()
const retryAfter = new Map()
let instroomPausedUntil = 0
// Per-process ceiling across all concurrent Discovery searches.
const maxPending = 12

async function photoFor(handle, platform, health) {
  const user = handle.trim().replace(/^@/, "").toLowerCase()
  if (!/^[\w.]{1,30}$/.test(user) || /^\.+$/.test(user)) return null
  const base = (process.env.INSTROOM_API_BASE_URL || process.env.NEXT_PUBLIC_INSTROOM_API_BASE_URL || "").trim().replace(/\/+$/, "")
  if (!base.startsWith("https://") || Date.now() < instroomPausedUntil) return null
  // Instagram: Meta first (free); the Instroom API spends the monthly RapidAPI calls, so it has the same stop as the stats refresh.
  if (platform === "instagram" && !metaUnavailable()) {
    const profile = await metaLookup(user, "followers")
    if (sameAccount(health, creatorId(profile)) === "no") return null
    const meta = metaFollowers(profile)
    if (meta?.photo) return meta.photo
  }
  if (platform === "instagram" && (await allowanceLeft()) < INSTAGRAM_RESERVE) return null
  const path = platform === "instagram" ? "/v2/" + user + "/instagram" : "/" + user + "/tiktok"
  const res = await fetch(base + path, { cache: "no-store", signal: AbortSignal.timeout(20000) })
  if ([401, 402, 403, 429].includes(res.status)) instroomPausedUntil = Date.now() + 60000
  if (!res.ok) return null
  const body = await res.json()
  const d = body.data || body.user || body
  return [d.photo, d.avatar, d.profile_picture_url, d.profile_pic_url].find(validPhoto) || null
}

function validPhoto(value) {
  return typeof value === "string" && /^https:\/\/[^\s/]+\//i.test(value)
}

async function savePhoto(db, row, health) {
  const link = await photoFor(row.handle, row.platform.toLowerCase(), health).catch(() => null)
  // Store the image itself (permanent link); the expiring CDN link only when storage isn't set up or fails.
  const avatarUrl = link && ((await persistAvatarUrl(link, row.id)) || link)
  if (!avatarUrl) {
    if (retryAfter.size >= 5000) retryAfter.delete(retryAfter.keys().next().value)
    retryAfter.set(row.id, Date.now() + 15 * 60000)
    return null
  }
  const result = await db.influencer.updateMany({
    where: { id: row.id, handle: row.handle, platform: row.platform, profile_image_url: row.profile_image_url,
      is_draft: false, is_suspended: false },
    data: { profile_image_url: avatarUrl },
  })
  return result.count ? { id: row.id, avatarUrl } : null
}

export async function discoveryPhotos(db, ids) {
  const rows = await db.influencer.findMany({
    where: { id: { in: ids }, is_draft: false, is_suspended: false, platform: { in: ["Instagram", "TikTok"] } },
    select: { id: true, handle: true, platform: true, profile_image_url: true },
  })
  const missing = rows.filter(row => !row.profile_image_url && !photoJob(row.id) && !pending.has(row.id) && !(retryAfter.get(row.id) > Date.now()))
  if (missing.length && (instroomPausedUntil > Date.now() || pending.size + missing.length > maxPending)) {
    return null
  }
  // Accounts that can't be reached aren't looked up (and paid for) just for a photo.
  const health = await healthOf(db, missing.map(row => row.id))
  const photos = await Promise.all(rows.map(row => {
    const id = row.id
    if (row.profile_image_url) return { id, avatarUrl: row.profile_image_url }
    // A stats or post check is already storing this one.
    const storing = photoJob(id)
    if (storing) return storing.then(avatarUrl => avatarUrl && { id, avatarUrl })
    if (retryAfter.get(id) > Date.now() || !health || !REACHABLE.includes(health.get(id)?.status ?? "UNKNOWN")) return null
    if (!pending.has(id)) pending.set(id, savePhoto(db, row, health.get(id)).finally(() => pending.delete(id)))
    return pending.get(id)
  }))
  return photos.filter(Boolean)
}
