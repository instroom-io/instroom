// Self-check for Meta usage header parsing (no network). Run: node lib/discovery-posts.check.mjs
import assert from "node:assert/strict"
import { readUsage } from "./discovery-posts.mjs"
assert.equal(readUsage('{"call_count":12,"total_time":5,"total_cputime":3}'), 12)
assert.equal(readUsage('{"123":[{"type":"instagram","call_count":4,"total_cputime":81,"total_time":9}]}'), 81)
assert.equal(readUsage(null), 0)
assert.equal(readUsage("nope"), 0)
console.log("discovery-posts ok")
