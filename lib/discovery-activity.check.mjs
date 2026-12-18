// Self-check for Instroom profile parsing (no network). Run: node lib/discovery-activity.check.mjs
import assert from "node:assert/strict"
import { instroomProfile as n } from "./discovery-activity.mjs"
assert.deepEqual(n({ data: { followers: 1234, engagement_rate: "3.456%" } }), { followers: 1234, rate: 3.46 })
assert.deepEqual(n({ user: { follower_count: "5600", engagement_rate: 2 } }), { followers: 5600, rate: 2 })
assert.deepEqual(n({ followers: 0, engagement_rate: "N/A" }), { followers: null, rate: null })
assert.deepEqual(n({ data: { followers: "12.3K" } }), { followers: null, rate: null })
assert.deepEqual(n(null), { followers: null, rate: null })
console.log("discovery-activity ok")
