// Self-check for Instroom profile parsing (no network). Run: node lib/discovery-activity.check.mjs
import assert from "node:assert/strict"
import { instroomProfile as n, metaFollowers } from "./discovery-activity.mjs"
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
console.log("discovery-activity ok")
