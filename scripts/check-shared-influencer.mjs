// Run: node scripts/check-shared-influencer.mjs
import assert from "node:assert/strict"
import { draftRowOnly, membershipRemoval, sharedRowUpdate } from "../lib/influencers/shared-record.ts"

// Removing a creator deletes the shared row only when it is a blank draft.
const rows = [{ id: "real", is_draft: false }, { id: "draft", is_draft: true }]
const left = id => {
  const where = draftRowOnly(id)
  return rows.filter(r => !Object.entries(where).every(([k, v]) => r[k] === v)).map(r => r.id)
}
assert.deepEqual(left("real"), ["real", "draft"], "a real creator stays in Discovery")
assert.deepEqual(left("draft"), ["real"], "a draft is cleaned up")

// Leaving a list clears every child row (MyISAM won't), and keeps orders and monitoring runs.
const db = new Proxy({}, { get: (_, model) => new Proxy({}, { get: (_, op) => args => ({ model, op, args }) }) })
const writes = membershipRemoval(db, { id: "m1", influencer_id: "i1" })
const models = op => writes.filter(w => w.op === op && w.args.where.brand_influencer_id === "m1").map(w => w.model).sort()
assert.deepEqual(models("deleteMany"), ["attribution", "brandInfluencerCustomValue", "brandPartner", "contentPost",
  "detectedPost", "outreachLog", "postDetectionSetting"])
assert.deepEqual(models("updateMany"), ["goAffProOrder", "monitoringRun", "shopifyOrder"])
assert.ok(writes.filter(w => w.op === "updateMany").every(w => w.args.data.brand_influencer_id === null))
assert.deepEqual(writes.slice(-2), [
  { model: "brandInfluencer", op: "delete", args: { where: { id: "m1" } } },
  { model: "influencer", op: "deleteMany", args: { where: draftRowOnly("i1") } },
], "membership after its children, then the draft row")

const stored = { full_name: "Old", email: "old@x.com", bio: "old bio", social_link: null, location: "Netherlands", gender: null, niche: null }
const input = { full_name: "New", email: " new@x.com ", bio: null, location: "Amsterdam", gender: "Female",
  follower_count: "5200", engagement_rate: "2.5", avg_likes: 0, avg_views: 10.6 }
assert.deepEqual(sharedRowUpdate(stored, input, { replaceProfile: true, zeroIsBlank: true }),
  { follower_count: 5200, avg_views: 11, engagement_rate: 2.5, full_name: "New", email: "new@x.com", gender: "Female" },
  "re-add: new values win, blanks and zeros never erase, location is kept")
assert.deepEqual(sharedRowUpdate(stored, input, { replaceProfile: false, zeroIsBlank: false }),
  { follower_count: 5200, avg_likes: 0, avg_views: 11, engagement_rate: 2.5, gender: "Female" },
  "listed elsewhere: only blanks are filled")
console.log("ok")
