export async function lookupInstagram(handle, token, datesOnly = false) {
  const username = handle.trim().replace(/^@/, "")
  if (!/^[\w.]{1,30}$/.test(username)) throw new Error("Invalid Instagram username")
  const url = new URL("https://graph.facebook.com/v27.0/17841456893636311")
  url.searchParams.set("fields", `business_discovery.username(${username}){username,followers_count,media.limit(12){timestamp,permalink,media_type,like_count,comments_count,view_count}}`)
  if (datesOnly === "followers") url.searchParams.set("fields", `business_discovery.username(${username}){username,followers_count}`)
  else if (datesOnly) url.searchParams.set("fields", `business_discovery.username(${username}){username,followers_count,media.limit(12){timestamp,permalink}}`)
  const res = await fetch(url, {headers: {Authorization: `Bearer ${token}`}, cache: "no-store", signal: AbortSignal.timeout(15000)})
  const body = await res.json()
  const data = body.business_discovery
  if (!res.ok || data?.username?.toLowerCase() !== username.toLowerCase()) {
    throw Object.assign(new Error("Meta lookup failed (" + (body.error?.code ?? res.status) + ")"), { code: body.error?.code ?? res.status })
  }
  return data
}

const count = n => Number.isSafeInteger(n) && n >= 0

export function discoveryFields(data) {
  const followers = data.followers_count
  if (!count(followers)) throw new Error("No follower count")
  const media = data.media?.data ?? []
  const posts = media.filter(p => count(p.like_count) && count(p.comments_count))
  const videos = media.filter(p => p.media_type === "VIDEO" && count(p.view_count))
  const interactions = posts.reduce((sum,p) => sum + p.like_count + p.comments_count, 0)
  const views = videos.reduce((sum,p) => sum + p.view_count, 0)
  return {
    ...postFields(data),
    follower_count: followers,
    engagement_posts: posts.length,
    viewed_videos: videos.length,
    discovery_engagement: followers && posts.length ? Math.round(interactions * 10000 / (posts.length * followers)) / 100 : null,
    discovery_views: videos.length ? Math.round(views / videos.length) : null,
  }
}

export function postFields(data) {
  if (!Array.isArray(data.media?.data)) return {}
  const latest = data.media.data.filter(p => Number.isFinite(Date.parse(p.timestamp)))
    .sort((a,b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0]
  if (!latest && data.media.data.length) return {}
  return {
    last_post_at: latest ? new Date(latest.timestamp) : null,
    last_post_url: /^https:\/\/(www\.)?instagram\.com\//i.test(latest?.permalink) ? latest.permalink : null,
    posts_checked_at: new Date(),
  }
}
