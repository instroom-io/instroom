// Self-check for Instroom profile parsing and which API fills stats (fake network and db). Run: node lib/discovery-activity.check.mjs
import assert from "node:assert/strict"
import { checkActivity, instroomProfile as n, metaFollowers, statsFresh } from "./discovery-activity.mjs"
const none = { photo: null, followers: null, rate: null, views: null }
assert.deepEqual(n({ data: { followers: 1234, engagement_rate: "3.456%", photo: "https://cdn.example/a.jpg" } }),
  { photo: "https://cdn.example/a.jpg", followers: 1234, rate: 3.46, views: null })
assert.deepEqual(n({ user: { follower_count: "5600", engagement_rate: 2, avg_video_views: "12.5K" } }), { ...none, followers: 5600, rate: 2, views: 12500 })
assert.deepEqual(n({ followers: 0, engagement_rate: "N/A", avg_views: "1,234", avatar: "http://insecure/a.jpg" }), { ...none, views: 1234 })
assert.deepEqual(n({ data: { followers: "12.3K", avg_views: "N/A" } }), none)
assert.deepEqual(n(null), none)
// TikTok responses use the same fields with string values.
assert.deepEqual(n({ followers: "15733", avg_views: "20.2K", engagement_rate: "12.97%", avatar: "https://p16.tiktokcdn.com/x" }),
  { photo: "https://p16.tiktokcdn.com/x", followers: 15733, rate: 12.97, views: 20200 })
// Meta business_discovery: followers + photo; nothing usable means fall back to the Instroom API.
assert.deepEqual(metaFollowers({ username: "a", followers_count: 5200, profile_picture_url: "https://scontent.cdn/x.jpg" }), { followers: 5200, photo: "https://scontent.cdn/x.jpg" })
assert.deepEqual(metaFollowers({ username: "a", followers_count: 5200 }), { followers: 5200, photo: null })
assert.equal(metaFollowers({ failed: true }), null)
assert.equal(metaFollowers({ username: "a", followers_count: 0 }), null)
assert.equal(metaFollowers(null), null)

// Which API fills what, with a fake network and db.
process.env.INSTROOM_API_BASE_URL = "https://instroom.test"
process.env.META_INSTAGRAM_ACCESS_TOKEN = "test"
let instroomStatus = 200, avgViews = "1K", saved = {}
globalThis.fetch = async url => {
  url = String(url)
  if (url.endsWith("/api/usage")) return Response.json({ remaining: 20000 })
  if (url.startsWith("https://instroom.test")) return Response.json({ followers: 5000, engagement_rate: "3%", avg_views: avgViews }, { status: instroomStatus })
  return Response.json({ business_discovery: { username: "a", followers_count: 5200, media: { data: [
    { timestamp: "2026-01-01T00:00:00Z", media_type: "VIDEO", like_count: 100, comments_count: 4, view_count: 900 }] } } })
}
const db = { influencer: { updateMany: async ({ data }) => { Object.assign(saved, data) } } }
const creator = { id: "1", handle: "a", platform: "Instagram", stats_checked_at: null, posts_checked_at: null }
// A post check saves Meta's followers but must not mark engagement and views as checked.
await checkActivity(db, creator)
assert.equal(saved.follower_count, 5200)
assert.ok(saved.posts_checked_at && !("stats_checked_at" in saved))
// Stats come from the Instroom API.
saved = {}
await checkActivity(db, creator, true)
assert.deepEqual([saved.follower_count, saved.engagement_rate, saved.avg_views], [5000, 3, 1000])
assert.ok(!("discovery_views" in saved))
assert.ok(statsFresh(saved))
// Instroom without views: its followers and rate stay, Meta adds the views.
saved = {}; avgViews = "N/A"
await checkActivity(db, creator, true)
assert.deepEqual([saved.follower_count, saved.engagement_rate, saved.avg_views, saved.discovery_views], [5000, 3, undefined, 900])
// Instroom failing: Meta's followers, engagement and views are kept, and the creator is due again within about an hour.
saved = {}; instroomStatus = 500
await checkActivity(db, creator, true)
assert.deepEqual([saved.follower_count, saved.discovery_engagement, saved.discovery_views], [5200, 2, 900])
assert.ok(statsFresh(saved) && saved.stats_checked_at < new Date(Date.now() - 2.9 * 86400000))
console.log("discovery-activity ok")
