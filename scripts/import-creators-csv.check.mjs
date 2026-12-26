// Self-check for the creators CSV parser (no database). Run: node scripts/import-creators-csv.check.mjs
import assert from "node:assert/strict"
import { parseLine, normalize } from "./import-creators-csv.mjs"
assert.deepEqual(parseLine('a,"b, c","say ""hi""",'), ["a", "b, c", 'say "hi"', ""])
const r = normalize({ "Instagram Handle": " @Some.User ", Location: "USA", "Followers Count": "12,300", "Contact Info / Email": "x@y.com", Gender: "Female" })
assert.equal(r.handle, "some.user"); assert.equal(r.location, "United States"); assert.equal(r.follower_count, 12300); assert.equal(r.email, "x@y.com")
assert.equal(normalize({ "Instagram Handle": "bad handle!" }), null)
assert.equal(normalize({ "Instagram Handle": "ok", "Contact Info / Email": "DM on IG" }).email, null)
console.log("import-creators-csv ok")
