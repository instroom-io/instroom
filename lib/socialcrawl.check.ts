// Self-check for lib/socialcrawl.ts query building (no network, no credits).
// Run: npx tsx --conditions=react-server lib/socialcrawl.check.ts
import assert from "node:assert/strict"
import { buildCreatorQuery, mapCreator } from "./socialcrawl"

const q = buildCreatorQuery({ p: "Instagram", q: "fitness", c: ["ph", "us"], min: "10000", max: "", rate: "3", e: true, v: true, days: "30", views: "5000" })
assert.ok(q instanceof URLSearchParams)
assert.equal(q.get("platforms"), "instagram")
assert.equal(q.get("country"), "PH,US")
assert.equal(q.get("min_followers"), "10000")
assert.equal(q.get("max_followers"), null)
assert.equal(q.get("min_engagement_rate"), "0.03")
assert.equal(q.get("has_contact"), "email")
assert.equal(q.get("verified"), "true")

const all = buildCreatorQuery({ q: "beauty" }) as URLSearchParams
assert.equal(all.get("platforms"), "instagram,tiktok,youtube")

const h = buildCreatorQuery({ p: "TikTok", q: "@some.user" }) as URLSearchParams
assert.equal(h.get("handles"), "tiktok:some.user")
assert.equal(h.get("purpose"), "creator")
assert.equal(h.get("keywords"), null)

assert.equal(typeof buildCreatorQuery({ q: "  " }), "string")
assert.equal(typeof buildCreatorQuery({ q: "@bad handle!" }), "string")
assert.equal(typeof buildCreatorQuery({ p: "MySpace", q: "x" }), "string")

const c = mapCreator({
  account: { key: "instagram:a", platform: "instagram", username: "a", followers: 1200, metrics: { engagement_rate: 0.021631, median_views: 3424 }, contacts: [{ kind: "email", value: "a@b.co" }], country: { value: "PH", name: "Philippines" } },
  judgments: { niche: [{ id: "fitness_workout" }] },
})
assert.equal(c?.engagementRate, 2.2)
assert.equal(c?.country, "ph")
assert.equal(c?.tags, "Fitness Workout")
assert.equal(c?.hasEmail, true)
assert.equal(mapCreator({ account: { platform: "instagram" } }), null)
console.log("socialcrawl checks passed")
