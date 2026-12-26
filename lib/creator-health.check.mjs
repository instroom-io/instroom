// Self-check for creator account health: the numbered cases of the health brief (fake database and APIs, nothing paid).
// Run: node lib/creator-health.check.mjs
// Cases 21, 24 and 25 (cached searches, pages and counts after exclusion) are about searching: scripts/discovery-search.check.mjs.
import assert from "node:assert/strict"
Object.assign(process.env, { INSTROOM_API_BASE_URL: "https://instroom.test", META_INSTAGRAM_ACCESS_TOKEN: "secret-token", DISCOVERY_HEALTH: "1" })
for (const name of ["CLOUDINARY_CLOUD_NAME", "DISCOVERY_HEALTH_RETRY_HOURS", "DISCOVERY_META_ID_SCOPE", "DISCOVERY_HIDE_UNAVAILABLE", "DISCOVERY_HIDE_INACTIVE_DAYS"]) delete process.env[name]
const logged = []
console.warn = console.error = (...args) => logged.push(args.join(" "))

// ── A clock that can be moved ───────────────────────────────────────────────
const RealDate = Date, HOUR = 3600000, DAY = 24 * HOUR
let shift = 0
globalThis.Date = class extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + shift) }
  static now() { return RealDate.now() + shift }
}
const later = ms => { shift += ms }
const ago = days => new Date(Date.now() - days * DAY)
const hoursUntil = date => Math.round((date - Date.now()) / HOUR)

// ── Database ────────────────────────────────────────────────────────────────
const time = v => v instanceof RealDate ? v.getTime() : v
const ops = { in: (v, w) => w.includes(v), notIn: (v, w) => !w.includes(v), not: (v, w) => v !== w, lt: (v, w) => v != null && v < w, lte: (v, w) => v != null && v <= w,
  gt: (v, w) => v != null && v > w, gte: (v, w) => v != null && v >= w, startsWith: (v, w) => String(v ?? "").startsWith(w) }
let db
const related = { health: row => db.influencerHealth.rows.find(h => h.influencer_id === row.id), influencer: h => db.influencer.rows.find(row => row.id === h.influencer_id) }
const matches = (row, where = {}) => Object.entries(where).every(([key, rule]) => {
  if (key === "OR") return rule.some(w => matches(row, w))
  if (key === "AND") return rule.every(w => matches(row, w))
  if (key === "brandInfluencers") return row.listed === !!rule.some
  if (related[key]) { const other = related[key](row); return rule.is === null ? !other : !!other && matches(other, rule.is) }
  if (rule === null || typeof rule !== "object" || rule instanceof RealDate) return time(row[key] ?? null) === time(rule)
  return Object.entries(rule).every(([op, want]) => ops[op](row[key], want))
})
const table = (rows, id = "key") => ({
  rows,
  async findMany({ where, take, orderBy, select }) {
    await null
    const found = rows.filter(row => matches(row, where)), [by] = Object.keys(orderBy || {})
    if (by) found.sort((a, b) => (time(a[by]) - time(b[by])) * (orderBy[by] === "desc" ? -1 : 1))
    return found.slice(0, take).map(row => ({ ...row, ...(select?.influencer ? { influencer: { ...related.influencer(row) } } : {}) }))
  },
  async findFirst(query) { return (await this.findMany(query))[0] ?? null },
  async findUnique({ where }) { await null; const row = rows.find(r => matches(r, where)); return row ? { ...row } : null },
  async updateMany({ where, data }) { await null; const found = rows.filter(row => matches(row, where)); found.forEach(row => Object.assign(row, data)); return { count: found.length } },
  async createMany({ data }) { await null; for (const row of data) if (!rows.some(r => r[id] === row[id])) rows.push({ ...row }) },
  async deleteMany({ where }) { await null; rows.splice(0, rows.length, ...rows.filter(row => !matches(row, where))) },
  async upsert({ where, create, update }) { await null; const row = rows.find(r => matches(r, where)); if (row) Object.assign(row, update); else rows.push({ ...create }) },
})
const creator = (id, extra) => ({ id, handle: id, platform: "Instagram", is_draft: false, is_suspended: false, listed: false, profile_image_url: "https://res.cloudinary.com/x/" + id,
  follower_count: 9000, engagement_rate: 2, avg_views: 700, stats_checked_at: ago(100), posts_checked_at: ago(100), last_post_at: ago(45), last_post_url: "https://www.instagram.com/p/old", ...extra })
const row = id => db.influencer.rows.find(r => r.id === id)
const health = id => db.influencerHealth.rows.find(h => h.influencer_id === id)

// ── The outside APIs ────────────────────────────────────────────────────────
let calls, instroom, meta
const found = () => Response.json({ followers: 12000, engagement_rate: "3%", avg_views: "1K" })
const wrapped = code => () => new Response(`{"message":"Request failed with status code ${code}"}`, { status: 502 })
const notFound = wrapped(404), privateOne = wrapped(403)
const metaProfile = (id, posted = 2) => Response.json({ business_discovery: { ...(id ? { id } : {}), followers_count: 12500, media: { data: [
  { timestamp: ago(posted).toISOString(), permalink: "https://www.instagram.com/p/new", media_type: "VIDEO", like_count: 240, comments_count: 10, view_count: 900 }] } } })
const metaError = (code, status = 400) => Response.json({ error: { code } }, { status })
const nothing = () => metaError(110)
globalThis.fetch = async url => {
  url = decodeURIComponent(String(url))
  if (url.endsWith("/api/usage")) return Response.json({ remaining: 50000 })
  const kind = url.startsWith("https://instroom.test") ? "instroom" : "meta"
  calls[kind]++
  await new Promise(resolve => setTimeout(resolve, 2))
  if (kind === "instroom") return instroom(url.split("/").at(-2))
  const handle = url.match(/username\(([^)]+)\)/)[1], res = await meta(handle)
  if (!res.ok) return res
  const body = await res.json()
  body.business_discovery.username = handle
  return Response.json(body)
}

const { activityOf, decide, nextHealth, resting, saveHealth, trusted, visible } = await import("./creator-health.mjs")
const { refreshStale } = await import("./discovery-refresh-job.mjs")
const { startRefresh, finishing } = await import("./discovery-activity.mjs")
// A new database, two hours later: pauses, remembered failures and remembered answers have all ended.
const start = (...rows) => {
  later(2 * HOUR)
  // Rows were made before the clock moved; two hours older changes nothing.
  db = { influencer: table(rows, "id"), influencerHealth: table([], "influencer_id"), monitoringLock: table([]) }
  calls = { instroom: 0, meta: 0 }; instroom = found; meta = nothing
}
const look = async (id, stats = true) => { await Promise.all(startRefresh(db, [{ ...row(id) }], stats, stats ? 0 : undefined)); await finishing() }
// The API is finding other accounts, so its "not found" can be believed.
const working = key => { for (let i = 0; i < 10; i++) trusted(key, true) }
const miss = async id => { working(row(id).platform); await look(id) }
const known = (id, extra) => db.influencerHealth.rows.push({ influencer_id: id, status: "ACTIVE", status_reason: null, platform_creator_id: null, failures: 0, checked_at: ago(1),
  last_ok_at: ago(1), next_check_at: null, unavailable_since: null, deletion_confirmed_at: null, posts_verified_at: null, ...extra })
const numbers = id => [row(id).follower_count, row(id).engagement_rate, row(id).avg_views, row(id).last_post_url]
const OLD = [9000, 2, 700, "https://www.instagram.com/p/old"]
const passed = []
const test = async (name, run) => { try { await run(); passed.push(name) } catch (error) { console.log("FAILED: " + name); throw error } }

await test("1 active creator with a recent post, with and without an id in Meta's answer", async () => {
  for (const id of ["17841400000000011", null]) {
    start(creator("a")); meta = () => metaProfile(id)
    await look("a", false)
    assert.deepEqual([health("a").status, health("a").platform_creator_id ?? null, activityOf(row("a").last_post_at, health("a").posts_verified_at), row("a").follower_count],
      ["ACTIVE", id && "meta:" + id, "HIGHLY_ACTIVE", 12500])
  }
  // The stats lookup saves the id too, and an answer without one never clears it.
  start(creator("a")); instroom = () => new Response(null, { status: 500 }); meta = () => metaProfile("11")
  await look("a")
  assert.equal(health("a").platform_creator_id, "meta:11")
  meta = () => metaProfile(null); await look("a", false)
  assert.equal(health("a").platform_creator_id, "meta:11")
})
await test("2, 3, 4 inactive for 90 days, 180 days, over a year: activity only, the account stays ACTIVE", async () => {
  for (const [days, name] of [[45, "LESS_ACTIVE"], [90, "OCCASIONALLY_ACTIVE"], [91, "INACTIVE"], [181, "DORMANT"], [400, "LONG_TERM_INACTIVE"]]) {
    start(creator("a", { last_post_at: null })); meta = () => metaProfile("11", days - 0.01)
    await look("a", false)
    assert.deepEqual([health("a").status, activityOf(row("a").last_post_at, health("a").posts_verified_at)], ["ACTIVE", name])
  }
})
await test("5 unknown latest post date is not inactive", () => assert.equal(activityOf(null, ago(1)), "UNKNOWN"))
await test("6 outdated activity check is not inactive", () => {
  assert.deepEqual([activityOf(ago(200), ago(61)), activityOf(ago(200), null), activityOf(ago(200), ago(59)), activityOf(ago(10), null)], ["UNKNOWN", "UNKNOWN", "DORMANT", "ACTIVE"])
  process.env.DISCOVERY_HIDE_INACTIVE_DAYS = "180"
  start(creator("sure", { last_post_at: ago(300) }), creator("stale", { last_post_at: ago(300) }), creator("never", { last_post_at: ago(300) }), creator("nodate", { last_post_at: null }))
  known("sure", { posts_verified_at: ago(5) }); known("stale", { posts_verified_at: ago(130) }); known("nodate", { posts_verified_at: ago(5) })
  assert.deepEqual(db.influencer.rows.filter(r => matches(r, visible())).map(r => r.id), ["stale", "never", "nodate"])
  delete process.env.DISCOVERY_HIDE_INACTIVE_DAYS
})
await test("7, 10 deleted and suspended: only a person sets them, then no paid lookups, hidden, and nothing erased", async () => {
  for (const outcome of ["ok", "private", "missing", "doubtful", "unproven", "reused", "unlisted"]) for (const status of [undefined, "ACTIVE", "PRIVATE", "PENDING_VERIFICATION", "UNAVAILABLE", "UNKNOWN"])
    assert.ok(!["DELETED", "SUSPENDED"].includes(nextHealth(status && { status, failures: 99 }, outcome)?.status))
  for (const decision of ["DELETED", "SUSPENDED"]) {
    start(creator("a"), creator("b"))
    assert.equal(await decide(db, "a", decision), true)
    assert.equal(await decide(db, "nobody", decision), false)
    assert.deepEqual([health("a").status, !!health("a").deletion_confirmed_at, numbers("a")], [decision, decision === "DELETED", OLD])
    later(400 * DAY)
    await refreshStale(db, { posts: 10, stats: 10 })
    assert.deepEqual([health("a").status, numbers("a"), row("b").follower_count, calls.instroom], [decision, OLD, 12000, 1])
    assert.deepEqual(db.influencer.rows.filter(r => matches(r, visible())).map(r => r.id), ["b"])
    // Whoever has the username now doesn't bring it back.
    meta = () => metaProfile("99"); await look("a", false)
    assert.deepEqual([health("a").status, numbers("a")], [decision, OLD])
    // A lookup that was already running can't undo the decision.
    await saveHealth(db, "a", undefined, "ok", { platformId: "meta:1" })
    assert.equal(health("a").status, decision)
  }
})
await test("8, 18 not found again and again (a deactivated account looks the same): PENDING_VERIFICATION, then UNAVAILABLE, never DELETED", async () => {
  const tiktok = () => new Response("Failed to fetch data from TikTok API.", { status: 502 })
  for (const [platform, answer] of [["Instagram", notFound], ["TikTok", tiktok]]) {
    start(creator("a", { platform })); instroom = answer
    const seen = []
    for (let i = 0; i < 7; i++) {
      await miss("a")
      seen.push([health("a").status, health("a").failures, hoursUntil(health("a").next_check_at)])
      // Until then no paid lookup, whoever asks, and it isn't kept from the background job as a failed lookup.
      const before = calls.instroom
      await look("a")
      assert.deepEqual([calls.instroom, db.monitoringLock.rows.length], [before, 0])
      later(health("a").next_check_at - Date.now() + 1000)
    }
    assert.deepEqual(seen, [["PENDING_VERIFICATION", 1, 6], ["PENDING_VERIFICATION", 2, 24], ["PENDING_VERIFICATION", 3, 72], ["UNAVAILABLE", 4, 168],
      ["UNAVAILABLE", 5, 720], ["UNAVAILABLE", 6, 720], ["UNAVAILABLE", 7, 720]])
    assert.deepEqual(numbers("a"), OLD)
  }
})
await test("9 private", async () => {
  start(creator("a")); instroom = privateOne
  await miss("a")
  assert.deepEqual([health("a").status, health("a").failures, hoursUntil(health("a").next_check_at), numbers("a")], ["PRIVATE", 0, 168, OLD])
  later(8 * DAY); instroom = found
  await refreshStale(db, { posts: 0, stats: 5 })
  assert.deepEqual([health("a").status, row("a").follower_count], ["ACTIVE", 12000])
})
await test("11 username change: noted, never merged", async () => {
  start(creator("old"), creator("new")); known("old", { platform_creator_id: "meta:7" }); instroom = notFound
  await miss("old")
  meta = handle => handle === "new" ? metaProfile("7") : nothing()
  await look("new", false)
  assert.deepEqual([health("old").status, health("old").status_reason, health("new").status, db.influencer.rows.length, row("old").handle, numbers("old")],
    ["PENDING_VERIFICATION", "renamed", "ACTIVE", 2, "old", OLD])
})
await test("12 a different creator reuses the username: their numbers are not saved; a new Meta app marks nobody", async () => {
  for (const stats of [false, true]) {
    start(creator("a")); known("a", { platform_creator_id: "meta:7" }); working("meta ids")
    // The paid API answers in full; Meta is still asked for the id.
    meta = () => metaProfile("8")
    await look("a", stats)
    assert.deepEqual([health("a").status, health("a").status_reason, health("a").platform_creator_id, numbers("a")], ["UNAVAILABLE", "username_reused", "meta:7", OLD])
  }
  // Nothing recorded without other matches, but not paid for on every search either.
  start(creator("a")); known("a", { platform_creator_id: "meta:7" }); meta = () => metaProfile("8")
  await look("a")
  assert.deepEqual([health("a").status, numbers("a"), Date.now() - row("a").stats_checked_at < HOUR], ["ACTIVE", OLD, true])
  start(...Array.from({ length: 60 }, (_, i) => creator("m" + i))); db.influencer.rows.forEach((r, i) => known(r.id, { platform_creator_id: "meta:" + i }))
  meta = () => metaProfile("999")
  await refreshStale(db, { posts: 60, stats: 0 })
  assert.equal(calls.meta, 60)
  assert.ok(db.influencerHealth.rows.every(h => h.status === "ACTIVE"))
  // The app changes while this server has plenty of matches: a handful at most.
  start(...Array.from({ length: 200 }, (_, i) => creator("m" + i))); db.influencer.rows.forEach((r, i) => known(r.id, { platform_creator_id: "meta:" + i }))
  for (let i = 0; i < 5; i++) working("meta ids")
  meta = () => metaProfile("999")
  await refreshStale(db, { posts: 200, stats: 0 })
  assert.ok(db.influencerHealth.rows.filter(h => h.status !== "ACTIVE").length <= 5)
  // Turning private or getting a photo doesn't let the new owner in.
  assert.equal(nextHealth({ status: "UNAVAILABLE", status_reason: "username_reused" }, "private").status, undefined)
  const { discoveryPhotos } = await import("./discovery-photos.mjs")
  start(creator("p", { profile_image_url: null }), creator("q", { profile_image_url: null }))
  known("p", { status: "UNAVAILABLE", next_check_at: ago(1) }); known("q", { platform_creator_id: "meta:7" })
  meta = async () => { const body = await metaProfile("8").json(); body.business_discovery.profile_picture_url = "https://cdn.test/new.jpg"; return Response.json(body) }
  assert.deepEqual([await discoveryPhotos(db, ["p", "q"]), calls], [[], { instroom: 0, meta: 1 }])
})
await test("saved states that can't be read: nobody is looked up or overwritten", async () => {
  start(creator("a")); known("a", { status: "UNAVAILABLE", status_reason: "username_reused", platform_creator_id: "meta:7", next_check_at: ago(-20) })
  const read = db.influencerHealth.findMany
  db.influencerHealth.findMany = async () => { throw Object.assign(new Error("pool"), { code: "P2024" }) }
  await look("a"); await look("a", false)
  db.influencerHealth.findMany = read
  assert.deepEqual([calls, health("a").platform_creator_id, numbers("a")], [{ instroom: 0, meta: 0 }, "meta:7", OLD])
})
await test("two checks of one creator at once: the older knowledge gives way", async () => {
  // A personal account: "Meta has nothing" never replaces what the stats check found.
  start(creator("a")); await saveHealth(db, "a", undefined, "missing"); await saveHealth(db, "a", undefined, "unlisted")
  assert.equal(health("a").status, "PENDING_VERIFICATION")
  // Seen alive meanwhile: a slower "not found" is dropped.
  start(creator("a")); known("a", { status: "PENDING_VERIFICATION", failures: 3, next_check_at: ago(1) })
  let read = { ...health("a") }
  await saveHealth(db, "a", read, "ok"); await saveHealth(db, "a", read, "missing")
  assert.deepEqual([health("a").status, health("a").failures], ["ACTIVE", 0])
  // Found to be someone else's meanwhile: a slower answer without an id doesn't undo that.
  read = { ...health("a") }; working("meta ids"); working("meta ids")
  await saveHealth(db, "a", read, "reused"); await saveHealth(db, "a", read, "ok")
  assert.equal(health("a").status_reason, "username_reused")
  // Restored by a person meanwhile.
  await decide(db, "a", "DELETED"); read = { ...health("a") }; later(1000); await decide(db, "a", "RESTORE")
  await saveHealth(db, "a", read, "unproven")
  assert.deepEqual([health("a").status, !!health("a").next_check_at], ["PENDING_VERIFICATION", true])
})
await test("answers without posts, and names that can't exist, count as checked and don't pause Meta", async () => {
  for (const on of ["1", ""]) {
    process.env.DISCOVERY_HEALTH = on
    start(...Array.from({ length: 12 }, (_, i) => creator("bad name " + i)), creator("empty"))
    meta = () => Response.json({ business_discovery: { followers_count: 5 } })
    for (const r of [...db.influencer.rows]) await look(r.id, false)
    assert.equal(calls.meta, 1)
    assert.ok(db.influencer.rows.every(r => Date.now() - r.posts_checked_at < HOUR))
  }
  process.env.DISCOVERY_HEALTH = "1"
})
await test("13, 14, 15, 17 timeout, expired token, rate limit, both APIs down: nothing recorded against the account", async () => {
  const down = () => { throw new Error("timeout") }
  for (const [api, other] of [[down, down], [() => new Response(null, { status: 500 }), () => metaError(190)], [() => new Response(null, { status: 429 }), () => metaError(4)],
    [wrapped(429), () => metaError(10)], [() => new Response(null, { status: 401 }), () => metaError(2, 500)]]) for (const stats of [true, false]) {
    start(creator("a"), creator("b")); known("a"); instroom = api; meta = other
    const before = structuredClone([health("a"), numbers("a")])
    await look("a", stats); await look("b", stats)
    assert.deepEqual([health("a"), numbers("a"), health("b")].map(v => JSON.stringify(v)), [...before, undefined].map(v => JSON.stringify(v)))
  }
  assert.ok(logged.length && !logged.some(line => line.includes("secret-token")), "a token was logged")
})
await test("16 the first API fails, Meta answers", async () => {
  start(creator("a")); known("a", { status: "PENDING_VERIFICATION", failures: 2, next_check_at: ago(1) })
  instroom = notFound; meta = () => metaProfile("7")
  await look("a")
  assert.deepEqual([health("a").status, health("a").failures, row("a").follower_count], ["ACTIVE", 0, 12500])
})
await test("19 an outage that reads as not found or private: nobody is marked, nobody looks fresh, and calls stop", async () => {
  for (const on of ["1", ""]) for (const answer of [notFound, privateOne, wrapped(401)]) {
    process.env.DISCOVERY_HEALTH = on
    start(...Array.from({ length: 200 }, (_, i) => creator("a" + i, { platform: i % 2 ? "TikTok" : "Instagram", listed: i < 100 })))
    instroom = answer
    const old = ago(90)
    await refreshStale(db, { posts: 0, stats: 100 })
    assert.ok(calls.instroom <= 20, "kept paying: " + calls.instroom)
    for (let i = 0; i < 3; i++) { later(8 * DAY); await refreshStale(db, { posts: 0, stats: 100 }) }
    assert.equal(db.influencerHealth.rows.length, 0)
    assert.ok(db.influencer.rows.every(r => r.follower_count === 9000 && r.stats_checked_at < old))
  }
  process.env.DISCOVERY_HEALTH = "1"
  // It starts in the middle of a healthy run: only as many as the healthy answers can vouch for, and never more than "wait and see".
  start(...Array.from({ length: 200 }, (_, i) => creator("a" + i))); working("Instagram"); instroom = notFound
  await refreshStale(db, { posts: 0, stats: 200 })
  assert.ok(db.influencerHealth.rows.length <= 10 && db.influencerHealth.rows.every(h => h.status === "PENDING_VERIFICATION"))
  // Even an API that plainly answers 404 for everyone.
  start(...Array.from({ length: 50 }, (_, i) => creator("a" + i))); instroom = () => Response.json({}, { status: 404 })
  for (let i = 0; i < 6; i++) { await refreshStale(db, { posts: 0, stats: 50 }); later(8 * DAY) }
  assert.equal(db.influencerHealth.rows.length, 0)
})
await test("20 an unavailable creator is back: with the same id, without a stored id, and with an unproven id", async () => {
  const gone = { status: "UNAVAILABLE", failures: 5, unavailable_since: ago(40), next_check_at: ago(1) }
  start(creator("same"), creator("noid"), creator("unproven"))
  known("same", { ...gone, platform_creator_id: "meta:7" }); known("noid", gone); known("unproven", { ...gone, platform_creator_id: "meta:9" })
  meta = handle => handle === "same" ? metaProfile("7") : nothing()
  await refreshStale(db, { posts: 0, stats: 20 })
  assert.deepEqual([health("same").status, health("same").failures, health("same").unavailable_since, row("same").follower_count], ["ACTIVE", 0, null, 12000])
  assert.deepEqual([health("noid").status, row("noid").follower_count], ["ACTIVE", 12000])
  assert.deepEqual([health("unproven").status, health("unproven").status_reason, health("unproven").failures, numbers("unproven")], ["UNAVAILABLE", "identity_unproven", 5, OLD])
  // Not paid for again until its next check.
  assert.ok(health("unproven").next_check_at > new Date())
  const before = calls.instroom
  await look("unproven"); await refreshStale(db, { posts: 0, stats: 20 })
  assert.equal(calls.instroom, before)
  await decide(db, "unproven", "RESTORE")
  await refreshStale(db, { posts: 0, stats: 20 })
  assert.deepEqual([health("unproven").status, row("unproven").follower_count], ["ACTIVE", 12000])
})
await test("22, 23 campaigns and lists: health code only ever writes creator numbers, health and claims", async () => {
  start(creator("a", { listed: true })); instroom = notFound
  // Any other table, or removing a creator, would throw here.
  delete db.influencer.deleteMany
  db = new Proxy(db, { get: (target, name) => { if (!(name in target) && typeof name === "string") throw new Error("touched " + name); return target[name] } })
  for (let i = 0; i < 4; i++) { await miss("a"); later(31 * DAY) }
  assert.equal(health("a").status, "UNAVAILABLE")
  await decide(db, "a", "DELETED"); await decide(db, "a", "RESTORE")
  await refreshStale(db, { posts: 5, stats: 5 })
  assert.deepEqual([row("a").listed, row("a").handle, numbers("a")], [true, "a", OLD])
})
await test("26 the same check asked for many times is one lookup", async () => {
  start(creator("a")); instroom = privateOne; working("Instagram")
  await Promise.all(Array.from({ length: 50 }, () => look("a")))
  const [first, second] = await Promise.all([refreshStale(db, { posts: 5, stats: 5 }), refreshStale(db, { posts: 5, stats: 5, audit: true })])
  assert.ok((first === null) !== (second === null))
  assert.equal(calls.instroom, 1)
})
await test("27 an audit goes on where it stopped, free checks first, paid ones only up to their limit", async () => {
  start(...Array.from({ length: 12 }, (_, i) => creator("a" + i)), creator("t", { platform: "TikTok" }), creator("done"))
  known("done"); meta = handle => Number(handle.slice(1)) < 8 ? metaProfile("5" + handle.slice(1)) : nothing()
  await refreshStale(db, { posts: 5, stats: 0, audit: true })
  assert.deepEqual([calls.meta, calls.instroom, db.influencerHealth.rows.length], [5, 0, 6])
  for (let i = 0; i < 4; i++) await refreshStale(db, { posts: 5, stats: 0, audit: true })
  assert.deepEqual([calls.meta, calls.instroom], [12, 0])
  await refreshStale(db, { posts: 0, stats: 3, audit: true })
  assert.equal(calls.instroom, 3)
  await refreshStale(db, { posts: 0, stats: 3, audit: true }); await refreshStale(db, { posts: 0, stats: 3, audit: true })
  // 4 accounts Meta has nothing for, and the TikTok one.
  assert.deepEqual([calls.meta, calls.instroom, db.influencerHealth.rows.every(h => h.status === "ACTIVE")], [12, 5, true])
  // Creators that keep failing don't stop the others.
  start(...Array.from({ length: 10 }, (_, i) => creator("bad" + i, { platform: "TikTok", stats_checked_at: null })), creator("good", { platform: "TikTok" }))
  instroom = handle => handle === "good" ? found() : Response.json({ followers: 0 })
  for (let i = 0; i < 4; i++) { await refreshStale(db, { posts: 0, stats: 5, audit: true }); later(2 * HOUR) }
  assert.equal(health("good").status, "ACTIVE")
})
await test("28 a check whose server died is taken over", async () => {
  start(creator("a")); known("a", { status: "UNAVAILABLE", failures: 4, next_check_at: ago(1) })
  for (const key of ["dsc:job", "dsc:stats:a"]) db.monitoringLock.rows.push({ key, holder: "dead", locked_at: ago(1), expires_at: ago(0.001) })
  await refreshStale(db, { posts: 0, stats: 5 })
  assert.deepEqual([health("a").status, db.monitoringLock.rows.length], ["ACTIVE", 0])
})
await test("background job: due by activity, a fifth for accounts waiting for another check, which progress even if all are gone", async () => {
  start(...[["p10", 10], ["p70", 70], ["p300", 300], ["p500", 500], ["none", null]].map(([id, days]) =>
    creator(id, { platform: "TikTok", last_post_at: days && ago(days), stats_checked_at: ago(20) })))
  await refreshStale(db, { posts: 0, stats: 50 })
  assert.deepEqual(db.influencer.rows.filter(r => r.follower_count === 12000).map(r => r.id), ["p10", "p70", "none"])
  start(...Array.from({ length: 200 }, (_, i) => creator((i < 40 ? "gone" : "x") + i, { platform: "TikTok", ...(i < 40 ? { stats_checked_at: ago(1) } : {}) })))
  for (let i = 0; i < 40; i++) known("gone" + i, { status: "PENDING_VERIFICATION", failures: 3, next_check_at: ago(1) })
  instroom = handle => handle.startsWith("gone") ? notFound() : found()
  const run = await refreshStale(db, { posts: 0, stats: 200 })
  assert.deepEqual([run.queued.again, run.queued.stats, calls.instroom], [40, 160, 200])
  assert.equal(db.influencerHealth.rows.filter(h => h.status === "UNAVAILABLE").length, 40)
  // Accounts still waiting don't take anyone's place in a run.
  start(...Array.from({ length: 20 }, (_, i) => creator("rest" + i, { platform: "TikTok", stats_checked_at: null })), creator("due", { platform: "TikTok" }))
  for (let i = 0; i < 20; i++) known("rest" + i, { status: i % 2 ? "UNAVAILABLE" : "DELETED", failures: 4, next_check_at: i % 2 ? new Date(Date.now() + DAY) : null })
  await refreshStale(db, { posts: 0, stats: 5 })
  assert.deepEqual([calls.instroom, row("due").follower_count], [1, 12000])
  // Nothing healthy to compare with: they wait again without another mark, instead of being paid for every run.
  start(...Array.from({ length: 5 }, (_, i) => creator("gone" + i, { platform: "TikTok", stats_checked_at: ago(1) })))
  for (let i = 0; i < 5; i++) known("gone" + i, { status: "PENDING_VERIFICATION", failures: 2, next_check_at: ago(1) })
  instroom = notFound
  for (let i = 0; i < 3; i++) await refreshStale(db, { posts: 0, stats: 50 })
  assert.equal(calls.instroom, 5)
  assert.ok(db.influencerHealth.rows.every(h => h.failures === 2 && h.next_check_at > new Date()))
})
await test("creators who removed their newest post keep the saved date and don't fill every run", async () => {
  start(...Array.from({ length: 5 }, (_, i) => creator("a" + i, { last_post_at: ago(3), posts_checked_at: null })), creator("b"))
  meta = handle => metaProfile("7" + handle.charCodeAt(1), handle === "b" ? 1 : 50)
  for (let i = 0; i < 3; i++) { await refreshStale(db, { posts: 5, stats: 0 }); later(2 * HOUR) }
  assert.ok(row("a0").last_post_at > ago(4) && row("b").last_post_at > ago(2))
})
await test("switched off: nothing is read, written or hidden", async () => {
  delete process.env.DISCOVERY_HEALTH
  start(creator("a")); instroom = notFound
  let used = 0
  db.influencerHealth = new Proxy({}, { get: () => { used++; return async () => [] } })
  await miss("a"); await look("a", false)
  await refreshStale(db, { posts: 5, stats: 5 })
  await saveHealth(db, "a", undefined, "ok")
  assert.equal(used, 0)
  assert.deepEqual(visible(), {})
  await assert.rejects(refreshStale(db, { audit: true }))
  assert.ok(resting({ status: "DELETED" }))
})
for (const name of passed) console.log("ok  " + name)
console.log("creator-health ok")
