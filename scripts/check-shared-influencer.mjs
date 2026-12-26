// Run: node scripts/check-shared-influencer.mjs
import assert from "node:assert/strict"
import { draftRowOnly, sharedRowUpdate } from "../lib/influencers/shared-record.ts"

// Removing a creator deletes the shared row only when it is a blank draft.
const rows = [{ id: "real", is_draft: false }, { id: "draft", is_draft: true }]
const left = id => {
  const where = draftRowOnly(id)
  return rows.filter(r => !Object.entries(where).every(([k, v]) => r[k] === v)).map(r => r.id)
}
assert.deepEqual(left("real"), ["real", "draft"], "a real creator stays in Discovery")
assert.deepEqual(left("draft"), ["real"], "a draft is cleaned up")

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
