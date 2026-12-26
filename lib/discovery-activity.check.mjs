// Self-check for Instroom profile parsing and which API fills stats (fake network and db). Run: node lib/discovery-activity.check.mjs
import assert from "node:assert/strict"
import { checkActivity, MAX_RUNNING, instroomProfile as n, metaFollowers } from "./discovery-activity.mjs"
import { statsFresh } from "./discovery-config.mjs"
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
// A creator nothing could answer for isn't looked up again for 30 seconds (TikTok has no Meta fallback).
let looked = 0, atOnce = 0, most = 0
const network = globalThis.fetch, clock = Date.now
globalThis.fetch = async url => {
  if (String(url).endsWith("/api/usage")) return network(url)
  looked++; most = Math.max(most, ++atOnce)
  await new Promise(resolve => setTimeout(resolve, 5))
  atOnce--
  return network(url)
}
const later = ms => { const at = clock() + ms; Date.now = () => at }
const missing = { ...creator, id: "2", platform: "TikTok" }
await checkActivity(db, missing, true)
later(29000); await checkActivity(db, missing, true)
assert.equal(looked, 1)
later(31000); await checkActivity(db, missing, true)
assert.equal(looked, 2)
Date.now = clock
// Many searches at once: never more than MAX_RUNNING lookups together, but every creator still gets one.
looked = 0; most = 0; instroomStatus = 200; avgViews = "1K"
const crowd = (name, size) => Array.from({ length: size }, (_, i) => ({ ...creator, id: name + i, platform: "TikTok" }))
const running = crowd("crowd", MAX_RUNNING * 2 + 5).map(row => checkActivity(db, row, true))
// A post check doesn't wait behind them.
saved = {}
await checkActivity(db, { ...creator, id: "posts" })
assert.ok(saved.posts_checked_at && atOnce > 0)
await Promise.all(running)
assert.deepEqual([looked, most > MAX_RUNNING + 1], [MAX_RUNNING * 2 + 6, false])
// Failed saves give their slots back, and aren't paid for again straight away.
const broken = { influencer: { updateMany: async () => { throw new Error("database down") } } }
const lost = crowd("lost", MAX_RUNNING + 5)
looked = 0
await Promise.allSettled(lost.map(row => checkActivity(broken, row, true)))
await checkActivity(broken, lost[0], true)
assert.equal(looked, MAX_RUNNING + 5)
await checkActivity(db, { ...creator, id: "after", platform: "TikTok" }, true)
assert.equal(looked, MAX_RUNNING + 6)
// A stored photo is kept, also when it was saved while the lookup ran.
globalThis.fetch = async url => String(url).endsWith("/api/usage") ? network(url)
  : String(url).startsWith("https://instroom.test") ? Response.json({ followers: 5000, photo: "https://cdn.test/expiring.jpg" }) : new Response(null, { status: 404 })
const stored = "https://res.cloudinary.com/x/kept.jpg"
const withPhoto = { influencer: { ...db.influencer, findUnique: async () => ({ profile_image_url: stored }) } }
for (const [id, profile_image_url] of [["p1", null], ["p2", stored]]) {
  saved = {}
  await checkActivity(withPhoto, { ...creator, id, platform: "TikTok", profile_image_url }, true)
  assert.ok(saved.follower_count === 5000 && !("profile_image_url" in saved))
}
console.log("discovery-activity ok")
