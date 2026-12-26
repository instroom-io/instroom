// Self-check for refreshing creators across users and server instances (fake database and APIs, nothing paid).
// Run: node lib/discovery-refresh.check.mjs
import assert from "node:assert/strict"
process.env.INSTROOM_API_BASE_URL = "https://instroom.test"
process.env.META_INSTAGRAM_ACCESS_TOKEN = "test"
delete process.env.CLOUDINARY_CLOUD_NAME
console.warn = console.error = () => {}

// ── A database both "server instances" share ────────────────────────────────
const time = v => v instanceof Date ? v.getTime() : v
const fits = (value, rule) => {
  if (rule === undefined) return true
  if (rule === null || typeof rule !== "object" || rule instanceof Date) return time(value) === time(rule)
  return Object.entries(rule).every(([op, want]) => op === "in" ? want.includes(value) : op === "notIn" ? !want.includes(value) : op === "not" ? (value ?? null) !== want : value != null &&
    { lt: () => value < want, lte: () => value <= want, gt: () => value > want, gte: () => value >= want, startsWith: () => value.startsWith(want) }[op]())
}
const matches = (row, where) => Object.entries(where).every(([k, rule]) => k === "OR" ? rule.some(w => matches(row, w)) : k === "AND" ? rule.every(w => matches(row, w)) : k === "brandInfluencers" ? row.listed === !!rule.some : fits(row[k], rule))
const tick = (ms = 1) => new Promise(resolve => setTimeout(resolve, ms))
const table = rows => ({
  rows,
  async findMany({ where, take, orderBy }) {
    await tick()
    const found = rows.filter(row => matches(row, where)), [by] = Object.keys(orderBy || {})
    if (by) found.sort((a, b) => time(a[by]) - time(b[by]))
    return found.slice(0, take).map(row => ({ ...row }))
  },
  async findUnique({ where }) { await tick(); return { ...rows.find(row => row.id === where.id) } },
  async updateMany({ where, data }) { await tick(); const found = rows.filter(row => matches(row, where)); found.forEach(row => Object.assign(row, data)); return { count: found.length } },
  async createMany({ data }) { await tick(); for (const row of data) if (!rows.some(r => r.key === row.key)) rows.push({ ...row }) },
  async deleteMany({ where }) { await tick(); rows.splice(0, rows.length, ...rows.filter(row => !matches(row, where))) },
})
const DAY = 86400000, ago = days => new Date(Date.now() - days * DAY)
const creator = (id, extra) => ({ id, handle: id, platform: "Instagram", is_draft: false, is_suspended: false, listed: false, profile_image_url: "https://res.cloudinary.com/x/" + id,
  follower_count: 9000, engagement_rate: 2, avg_views: 700, discovery_engagement: null, discovery_views: null, stats_checked_at: ago(9), posts_checked_at: ago(20), last_post_at: ago(45), last_post_url: null, ...extra })
let db
const start = (...rows) => { db = { influencer: table(rows), monitoringLock: table([]) }; calls = { instroom: 0, meta: 0 }; instroom = () => ok(); meta = () => metaOk(); return rows }

// ── The outside APIs ────────────────────────────────────────────────────────
let calls, instroom, meta, wait = 5
const ok = (extra = {}) => Response.json({ followers: 12000, engagement_rate: "3%", avg_views: "1K", ...extra })
const metaOk = (extra = {}) => Response.json({ business_discovery: { username: "a", followers_count: 12500, media: { data: [
  { timestamp: ago(2).toISOString(), permalink: "https://www.instagram.com/p/new", media_type: "VIDEO", like_count: 240, comments_count: 10, view_count: 900 }] }, ...extra } })
const metaError = (code, status = 400) => Response.json({ error: { code } }, { status })
let remaining = 50000
globalThis.fetch = async url => {
  url = decodeURIComponent(String(url))
  if (url.endsWith("/api/usage")) return Response.json({ remaining })
  const kind = url.startsWith("https://instroom.test") ? "instroom" : "meta"
  calls[kind]++
  await tick(wait)
  const res = await (kind === "instroom" ? instroom : meta)(url)
  // Meta echoes the username that was asked for.
  if (kind === "meta" && res.ok) {
    const body = await res.json()
    if (body.business_discovery) body.business_discovery.username = url.match(/username\(([^)]+)\)/)[1]
    return Response.json(body)
  }
  return res
}
// Each import is a separate server instance: its own memory, the same database.
const instance = async () => {
  const lib = await import("./discovery-activity.mjs?" + Math.random())
  return { ...lib, refresh: (rows, stats = true) => Promise.allSettled(lib.startRefresh(db, rows.map(row => ({ ...row })), stats)) }
}
const clock = Date.now
const at = (ms, run) => { Date.now = () => clock() + ms; return Promise.resolve(run()).finally(() => { Date.now = clock }) }

// A. Refreshed five minutes ago: no call at all.
let one = await instance(), two = await instance()
let [row] = start(creator("a", { stats_checked_at: ago(5 / 1440) }))
await one.refresh([row])
assert.deepEqual(calls, { instroom: 0, meta: 0 })

// B. 9,000 saved, 12,000 really: saved with its time in one call, Meta not asked as the answer was complete. (Replacing it: discovery-search.check.)
;[row] = start(creator("b"))
await one.refresh([row]); await one.finishing()
assert.deepEqual([row.follower_count, row.engagement_rate, row.avg_views, calls.instroom, calls.meta], [12000, 3, 1000, 1, 0])
assert.ok(row.stats_checked_at > ago(0.01))
assert.equal(db.monitoringLock.rows.length, 0)

// D. 100 users on two instances want the same old creator, some a moment later: one lookup, and everyone waits for its numbers.
;[row] = start(creator("d")); wait = 300
const old = { ...row }, seen = []
await Promise.all(Array.from({ length: 100 }, async (_, i) => {
  await tick(i % 10 * 10)
  await (i % 2 ? one : two).refresh([old])
  seen.push(row.follower_count)
}))
assert.deepEqual([calls.instroom, seen.length, new Set(seen).size, seen[0]], [1, 100, 1, 12000])
// A user whose search read the old numbers just before they were saved doesn't trigger another one either.
await (await instance()).refresh([old])
assert.equal(calls.instroom, 1)
wait = 5

// F. Last post 45 days old, checked 20 days ago: checked again, and the newer post is saved.
;[row] = start(creator("f"))
await one.refresh([row], false)
assert.ok(row.last_post_at > ago(3) && row.posts_checked_at > ago(0.01) && row.follower_count === 12500 && row.stats_checked_at < ago(8))

// G. The Instroom API fails: Meta's followers, engagement, views and last post are saved from one call, and it is due again within an hour.
one = await instance()
;[row] = start(creator("g")); instroom = () => new Response(null, { status: 500 })
await one.refresh([row])
assert.deepEqual([row.follower_count, row.discovery_engagement, row.discovery_views, row.engagement_rate, calls.meta], [12500, 2, 900, 2, 1])
assert.ok(row.last_post_at > ago(3) && row.stats_checked_at < ago(2.9) && row.stats_checked_at > ago(3))

// H. Both fail: nothing changes, nothing counts as checked, and no instance retries for 30 seconds, then 60.
;[row] = start(creator("h")); instroom = () => new Response(null, { status: 500 }); meta = () => metaError(2, 500)
let saved = structuredClone(row)
await one.refresh([row]); await one.finishing()
assert.deepEqual(row, saved)
assert.equal(db.monitoringLock.rows[0].holder, "retry:1")
await (await instance()).refresh([row])
assert.equal(calls.instroom, 1)
const waits = () => (db.monitoringLock.rows[0].expires_at - clock()) / 1000
assert.ok(waits() > 25 && waits() <= 36)
db.monitoringLock.rows[0].expires_at = ago(0.001)
const next = await instance()
await next.refresh([row]); await next.finishing()
assert.equal(calls.instroom, 2)
assert.equal(db.monitoringLock.rows[0].holder, "retry:2")
assert.ok(waits() > 55 && waits() <= 72)
// The same for a last post check: a failure is not "no recent posts".
for (const failure of [() => metaError(2, 500), () => metaError(190), () => metaError(4), () => { throw new Error("timeout") }, () => Response.json({}, { status: 503 })]) {
  ;[row] = start(creator("h2")); meta = failure; saved = structuredClone(row)
  await (await instance()).refresh([row], false)
  assert.deepEqual(row, saved)
}
// Meta saying there is no such business account does count, and keeps the saved post.
;[row] = start(creator("h3")); meta = () => metaError(110)
await one.refresh([row], false)
assert.ok(row.posts_checked_at > ago(0.01) && row.last_post_at < ago(44))

// An expired Meta token, or an API that keeps failing, stops further calls for a while.
one = await instance()
let many = start(...Array.from({ length: 40 }, (_, i) => creator("t" + i))); meta = () => metaError(190)
await one.refresh(many.slice(0, 1), false); await one.refresh(many.slice(1), false)
assert.equal(calls.meta, 1)
one = await instance()
many = start(...Array.from({ length: 40 }, (_, i) => creator("u" + i, { platform: "TikTok" }))); instroom = () => { throw new Error("timeout") }
await one.refresh(many.slice(0, 10)); await one.refresh(many.slice(10))
assert.equal(calls.instroom, 10)
assert.ok(one.instroomUnavailable())
// A rate limit waits as long as the API asks.
one = await instance()
many = start(creator("v", { platform: "TikTok" })); instroom = () => new Response(null, { status: 429, headers: { "retry-after": "600" } })
await one.refresh(many)
await at(500000, () => assert.ok(one.instroomUnavailable()))
await at(700000, () => assert.ok(!one.instroomUnavailable()))

// I. An instance dies halfway: its claim ends after two minutes and someone else takes over.
one = await instance()
;[row] = start(creator("i"))
db.monitoringLock.rows.push({ key: "dsc:stats:i", holder: "dead", locked_at: ago(1), expires_at: ago(0.001) })
await one.refresh([row]); await one.finishing()
assert.deepEqual([row.follower_count, calls.instroom, db.monitoringLock.rows.length], [12000, 1, 0])
// A slow old answer never replaces a newer one.
;[row] = start(creator("i2"))
instroom = async () => { row.follower_count = 15000; row.stats_checked_at = new Date(Date.now() + 1); return ok() }
await one.refresh([row])
assert.equal(row.follower_count, 15000)
// Without the claims table lookups still run.
;[row] = start(creator("i3")); delete db.monitoringLock
await one.refresh([row])
assert.equal(row.follower_count, 12000)

// Partial and broken answers never clear what is saved.
;[row] = start(creator("p", { platform: "TikTok" })); instroom = () => Response.json({ followers: 9500, engagement_rate: "N/A" })
await one.refresh([row])
assert.deepEqual([row.follower_count, row.engagement_rate, row.avg_views], [9500, 2, 700])
;[row] = start(creator("p2", { platform: "TikTok" })); saved = structuredClone(row); instroom = () => Response.json({ followers: 0 })
await one.refresh([row])
assert.deepEqual(row, saved)
;[row] = start(creator("p3", { platform: "TikTok" })); instroom = () => new Response("<html>")
await one.refresh([row])
assert.equal(row.follower_count, 9000)

// Photos: the numbers are saved without waiting for the picture, which follows, also for the photo request that asks meanwhile.
;[row] = start(creator("photo", { profile_image_url: null })); instroom = () => ok({ photo: "https://cdn.test/a.jpg" })
const find = db.influencer.findUnique
db.influencer.findUnique = async q => { await tick(200); return find(q) }
const began = clock()
await one.refresh([row])
assert.ok(clock() - began < 150 && row.follower_count === 12000 && row.profile_image_url === null)
assert.equal(await one.photoJob("photo"), "https://cdn.test/a.jpg")
assert.equal(row.profile_image_url, "https://cdn.test/a.jpg")

// The scheduled job: creators on a list first, a fifth for the rest, one run at a time, and C: a creator saved at 900 is found again.
const { refreshStale } = await import("./discovery-refresh-job.mjs")
many = start(...Array.from({ length: 30 }, (_, i) => creator("j" + i, { listed: i < 20, stats_checked_at: ago(30 - i / 10) })), creator("c", { follower_count: 900, stats_checked_at: ago(99) }))
instroom = () => ok({ followers: 1500 })
const [first, second] = await Promise.all([refreshStale(db, { posts: 0, stats: 10 }), refreshStale(db, { posts: 0, stats: 10 })])
assert.ok((first === null) !== (second === null))
const checked = many.filter(row => row.stats_checked_at > ago(0.01))
assert.deepEqual([checked.length, checked.filter(row => row.listed).length, calls.instroom], [10, 8, 10])
assert.equal(many.at(-1).follower_count, 1500)
assert.equal(db.monitoringLock.rows.length, 0)
// Accounts that no longer exist never get a newer check time; they must not keep the others from their turn, run after run.
many = start(...Array.from({ length: 25 }, (_, i) => creator("gone" + i, { platform: "TikTok", stats_checked_at: null, listed: i < 20 })),
  ...Array.from({ length: 6 }, (_, i) => creator("ok" + i, { platform: "TikTok", listed: i < 3 })))
instroom = url => url.includes("gone") ? Response.json({ followers: 0 }) : ok()
for (let i = 0; i < 12; i++) {
  await at(700000 * (i + 1), () => refreshStale(db, { posts: 0, stats: 10 }))
  // Each run is a new server instance an hour later: retries that were due by then have ended.
  db.monitoringLock.rows.forEach(lock => { lock.expires_at = new Date(lock.expires_at - 3600000) })
}
assert.ok(many.slice(25).every(row => row.follower_count === 12000), "healthy creators never got their turn")
assert.ok(many.slice(0, 25).every(row => row.follower_count === 9000 && row.stats_checked_at === null))
assert.equal(calls.instroom, 6 + 25 * 3, "three tries each")
// A week later the job gives them another chance.
db.monitoringLock.rows.forEach(lock => { lock.expires_at = ago(7.1) })
await at(700000 * 14, () => refreshStale(db, { posts: 0, stats: 10 }))
assert.equal(calls.instroom, 91)
// Never checked creators, most of the table, don't keep active ones that are due from their turn, and still get some of every run.
many = start(...Array.from({ length: 200 }, (_, i) => creator("new" + i, { platform: "TikTok", stats_checked_at: null })),
  ...Array.from({ length: 5 }, (_, i) => creator("due" + i, { platform: "TikTok", last_post_at: ago(2), stats_checked_at: ago(10) })))
instroom = () => ok()
await at(700000 * 16, () => refreshStale(db, { posts: 0, stats: 20 }))
assert.ok(many.slice(200).every(row => row.follower_count === 12000))
assert.equal(calls.instroom, 20)
// Only Meta answers: not paid for again every run, though searches see the creator as due within the hour.
many = start(creator("half", { listed: true, last_post_at: ago(2) })); instroom = () => Response.json({ followers: 0 }); meta = () => metaOk()
const waited = () => db.monitoringLock.rows.forEach(lock => { lock.expires_at = ago(0.001) })
for (let i = 0; i < 96; i++) { await at(700000 * 17 + i * 900000, () => refreshStale(db, { posts: 0, stats: 5 })); waited() }
assert.equal(calls.instroom, 3, "paid lookups in a day")
assert.equal(many[0].follower_count, 12500)
// One failure is tried again by the job itself.
many = start(creator("brief", { platform: "TikTok" })); instroom = () => new Response(null, { status: 500 })
await at(700000 * 150, () => refreshStale(db, { posts: 0, stats: 5 }))
instroom = () => ok(); waited()
await at(700000 * 151, () => refreshStale(db, { posts: 0, stats: 5 }))
assert.equal(many[0].follower_count, 12000)
// A run in progress is only taken over once its claim has stopped being renewed; without the claims table no run starts.
many = start(creator("w", { platform: "TikTok" }))
db.monitoringLock.rows.push({ key: "dsc:job", holder: "x", locked_at: ago(0), expires_at: new Date(clock() + 1e12) })
assert.equal(await refreshStale(db, { posts: 0, stats: 5 }), null)
const { claim, renew } = await import("./discovery-lease.mjs")
db.monitoringLock.rows.length = 0
const turn = await claim(db, ["job"])
assert.ok(waits() <= 121)
await at(60000, () => renew(db, turn))
assert.ok(waits() > 170)
delete db.monitoringLock
assert.equal(await refreshStale(db, { posts: 0, stats: 5 }), null)
// While few monthly calls are left it leaves Instagram stats to searches.
remaining = 15000
many = start(creator("k"), creator("k2", { platform: "TikTok" }))
await at(700000 * 200, () => refreshStale(db, { posts: 0, stats: 10 }))
assert.deepEqual([many[0].follower_count, many[1].follower_count], [9000, 12000])
console.log("discovery-refresh ok")
