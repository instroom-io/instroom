// Self-check for Instroom follower parsing (no network). Run: node lib/discovery-activity.check.mjs
import assert from "node:assert/strict"
import { instroomFollowerCount as n } from "./discovery-activity.mjs"
assert.equal(n({ data: { followers: 1234 } }), 1234)
assert.equal(n({ user: { follower_count: "5600" } }), 5600)
assert.equal(n({ followers: 0 }), null)
assert.equal(n({ data: { followers: "12.3K" } }), null)
assert.equal(n(null), null)
console.log("discovery-activity ok")
