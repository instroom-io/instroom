// Self-check for Instroom profile parsing (no network). Run: node lib/discovery-activity.check.mjs
import assert from "node:assert/strict"
import { instroomProfile as n } from "./discovery-activity.mjs"
assert.deepEqual(n({ data: { followers: 1234, engagement_rate: "3.456%" } }), { followers: 1234, rate: 3.46, views: null })
assert.deepEqual(n({ user: { follower_count: "5600", engagement_rate: 2, avg_video_views: "12.5K" } }), { followers: 5600, rate: 2, views: 12500 })
assert.deepEqual(n({ followers: 0, engagement_rate: "N/A", avg_views: "1,234" }), { followers: null, rate: null, views: 1234 })
assert.deepEqual(n({ data: { followers: "12.3K", avg_views: "N/A" } }), { followers: null, rate: null, views: null })
assert.deepEqual(n(null), { followers: null, rate: null, views: null })
// TikTok responses use the same fields with string values.
assert.deepEqual(n({ followers: "15733", avg_views: "20.2K", engagement_rate: "12.97%" }), { followers: 15733, rate: 12.97, views: 20200 })
console.log("discovery-activity ok")
