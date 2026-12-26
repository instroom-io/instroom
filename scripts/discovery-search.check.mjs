// Compares the Discovery search before and after the performance work on the same made-up creators:
// same ids, order, totals, fields and list marks for every filter. No real database, network or credits.
// When creators are due for a refresh the two look up different ones on purpose, so there the new side is checked against
// the outside APIs' own numbers instead: everyone shown must really match.
// Run: node scripts/discovery-search.check.mjs [--bench | --options | --niches]     (needs git history: "before" is read from BASE)
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { registerHooks } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const BASE = "ec1d298"
const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const temp = mkdtempSync(join(tmpdir(), "discovery-check-"))
const ROUTE = "app/api/discovery/search/route.ts"
for (const file of [ROUTE, "lib/discovery-activity.mjs", "lib/discovery-posts.mjs", "lib/avatar-storage.mjs"]) {
  mkdirSync(dirname(join(temp, file)), { recursive: true })
  writeFileSync(join(temp, file), execFileSync("git", ["show", BASE + ":" + file], { cwd: root }))
}
const bases = { old: pathToFileURL(temp + "/").href, new: pathToFileURL(root + "/").href }

const js = code => "data:text/javascript," + encodeURIComponent(code)
const stubs = {
  "next/server": js("export const NextResponse=Response;export const after=fn=>{globalThis.T.after++;return fn()}"),
  "next-auth": js("export const getServerSession=async()=>globalThis.T.session()"),
  "@prisma/client": js("export const Prisma={}"),
  "@/lib/auth": js("export const authOptions={}"),
  "cloudinary": js("export const v2={config(){},uploader:{upload:async()=>{await new Promise(r=>setTimeout(r,globalThis.T.photoMs()));return{secure_url:'https://res.cloudinary.com/x/new'}}}}"),
}
registerHooks({ resolve(specifier, context, next) {
  if (stubs[specifier]) return { url: stubs[specifier], shortCircuit: true }
  const side = context.parentURL?.startsWith(bases.old) ? "old" : "new"
  if (specifier === "@/lib/prisma")
    return { url: js(`export const prisma=globalThis.T.db.${side};export const withDbRetry=fn=>fn()`), shortCircuit: true }
  if (specifier.startsWith("@/")) {
    const path = specifier.slice(2)
    return { url: bases[side] + path + (/\.\w+$/.test(path) ? "" : ".ts"), shortCircuit: true, ...(path.endsWith(".mjs") ? {} : { format: "module-typescript" }) }
  }
  return next(specifier, context)
} })

// ── Made-up creators ────────────────────────────────────────────────────────
const DAY = 86400000
const now = Date.now()
const pick = (list, n) => list[n % list.length]
const make = settled => Array.from({ length: 3000 }, (_, i) => {
  const n = (i * 7919) % 10007
  return {
    id: "c" + String(i).padStart(5, "0"),
    handle: pick(["mom", "the_mom", "fit.life", "Mombasa", "travel", "ana_b", "moeder"], n) + i,
    full_name: i % 9 ? "Name " + i : null, platform: pick(["Instagram", "TikTok", "Instagram", "YouTube"], n),
    email: pick(["a" + i + "@x.test", null, "bad mail@x", "b" + i + "@y.test", ""], n >> 1),
    gender: pick(["Female", "Male", null], n), social_link: null, bio: "bio " + i, profile_image_url: i % 5 ? "https://res.cloudinary.com/x/" + i : null,
    last_post_at: n % 4 ? new Date(now - (n % 120) * DAY - DAY / 2) : null, last_post_url: null,
    posts_checked_at: n % 3 ? new Date(now - DAY / 24) : null,
    stats_checked_at: settled ? new Date(now - DAY / 24) : n % 2 ? null : new Date(now - 9 * DAY),
    discovery_engagement: n % 7 ? null : 2.5, discovery_views: n % 7 ? null : 900, engagement_posts: 12, viewed_videos: 3,
    // Many equal follower counts, so ties must fall back to id.
    follower_count: (n % 60) * 500, engagement_rate: n % 3 ? (n % 80) / 10 : 0, avg_views: n % 3 ? n * 3 : 0,
    niche: pick(["Mom life", "Fitness", "Food • Moms", "", null], n >> 2),
    location: pick(["Netherlands", "USA", "US", "united states", "UK", "Belgium", null], n >> 1),
    is_draft: i % 50 === 0, is_suspended: i % 61 === 0, updated_at: new Date(now), verification_status: "pending",
  }
})

// ── The parts of Prisma these routes use ────────────────────────────────────
const low = v => typeof v === "string" ? v.toLowerCase() : v instanceof Date ? v.getTime() : v
const test = (value, rule) => {
  if (rule === null || typeof rule !== "object" || rule instanceof Date) return low(value) === low(rule)
  return Object.entries(rule).every(([op, want]) => {
    if (op === "in") return want.map(low).includes(low(value))
    if (op === "notIn") return !want.map(low).includes(low(value))
    if (value == null) return false
    if (op === "not") return !test(value, want)
    if (op === "startsWith") return low(value).startsWith(low(want.replace(/\\(.)/g, "$1")))
    if (op === "contains") return low(value).includes(low(want))
    const [a, b] = [low(value), low(want)]
    if (op in { gt: 1, gte: 1, lt: 1, lte: 1 }) return { gt: a > b, gte: a >= b, lt: a < b, lte: a <= b }[op]
    throw new Error("Unhandled filter " + op)
  })
}
const matches = (row, where) => {
  const text = Object.entries(where).filter(([, rule]) => typeof rule?.search === "string")
  if (text.length && !text.some(([k, rule]) => rule.search.match(/[^"]+(?="( "|$))/g).some(phrase => low(row[k] || "").includes(low(phrase))))) return false
  return Object.entries(where).every(([k, rule]) => k === "AND" ? rule.every(w => matches(row, w))
    : k === "OR" ? rule.some(w => matches(row, w)) : k === "health" ? (rule.is === null ? !row.health : !!row.health && matches(row.health, rule.is)) : rule === undefined || typeof rule?.search === "string" || test(row[k], rule))
}
const lag = ms => new Promise(resolve => setTimeout(resolve, ms))
let dbMs = 0, apiMs = 0
function fakeDb(rows, links) {
  const stats = { queries: 0, writes: 0, scans: 0, fields: 0 }
  const read = async () => { stats.queries++; await lag(dbMs) }
  const cut = (row, select) => select ? Object.fromEntries(Object.keys(select).map(k => [k, row[k]])) : { ...row }
  const locks = new Map()
  const held = where => [...locks.values()].filter(row => matches(row, where))
  return { stats, rows, locks, monitoringLock: {
    async findMany({ where }) { await read(); return held(where).map(row => ({ ...row })) },
    async createMany({ data }) { await read(); data.forEach(row => locks.has(row.key) || locks.set(row.key, row)) },
    async updateMany({ where, data }) { await read(); held(where).forEach(row => Object.assign(row, data)) },
    async deleteMany({ where }) { await read(); held(where).forEach(row => locks.delete(row.key)) },
  }, influencer: {
    async findMany({ where, select, take, skip = 0, orderBy }) {
      await read(); if (!where.id?.in) stats.scans++
      let found = rows.filter(row => matches(row, where))
      if (orderBy) found.sort((a, b) => b.follower_count - a.follower_count || (a.id < b.id ? -1 : 1))
      found = found.slice(skip, take ? skip + take : undefined)
      return found.map(row => cut(row, select))
    },
    async findFirst(query) { return (await this.findMany({ ...query, take: 1 }))[0] ?? null },
    // Like MySQL, which groups labels without regard to case.
    async groupBy({ by: [field], where, take }) {
      await read()
      const found = new Map(rows.filter(row => matches(row, where)).map(row => [low(row[field]), row[field]]))
      return [...found].sort(([a], [b]) => a < b ? -1 : 1).slice(0, take).map(([, value]) => ({ [field]: value }))
    },
    async findUnique({ where, select }) { await read(); return cut(rows.find(row => row.id === where.id), select) },
    async count({ where }) { await read(); stats.scans++; return rows.filter(row => matches(row, where)).length },
    async updateMany({ where, data }) {
      await read(); stats.writes++
      const found = rows.filter(row => row.id === where.id && matches(row, where))
      found.forEach(row => Object.assign(row, data)); return { count: found.length }
    },
  }, brandInfluencer: { async findMany({ where }) {
    await read()
    const user = where.brand.OR[0].owner_id
    return links.filter(l => l.brand === where.brand_id && l.user === user && where.influencer_id.in.includes(l.id)).map(l => ({ influencer_id: l.id }))
  } } }
}

// ── The two outside APIs ────────────────────────────────────────────────────
process.env.INSTROOM_API_BASE_URL = "https://instroom.test"
if (process.argv.includes("--options")) Object.assign(process.env, { DISCOVERY_EDGE_LOOKUPS: "5", DISCOVERY_NEAR_LIMIT_REFRESH_HOURS: "0.5", DISCOVERY_ALWAYS_WAIT: "1" })
process.env.META_INSTAGRAM_ACCESS_TOKEN = "test"
let calls = 0, paid = 0, photoMs = 0
const real = n => 1 + (n * 37) % 30000, realRate = n => (n % 90) / 10
globalThis.fetch = async url => {
  url = decodeURIComponent(String(url))
  if (url.endsWith("/api/usage")) return Response.json({ remaining: 20000 })
  if (url.startsWith("https://cdn.test")) return new Response("x", { headers: { "content-type": "image/png" } })
  calls++; if (url.startsWith("https://instroom.test")) paid++
  await lag(apiMs)
  const handle = url.match(/username\(([^)]+)\)/)?.[1] || url.replace("/v2", "").split("/")[3]
  const n = Number(handle.match(/\d+$/)[0])
  if (url.startsWith("https://instroom.test"))
    return Response.json({ followers: real(n), engagement_rate: realRate(n) + "%", avg_views: 100 + n, photo: photoMs ? "https://cdn.test/a.png" : null })
  return Response.json({ business_discovery: { username: handle, followers_count: real(n),
    media: { data: n % 6 ? [{ timestamp: new Date(now - (n % 100) * DAY - DAY / 2).toISOString(), permalink: "https://www.instagram.com/p/" + n }] : [] } } })
}

const user = (id = "u1") => ({ user: { id } })
globalThis.T = { after: 0, photoMs: () => photoMs, session: () => user(), db: {} }
const routes = {}
// Each side keeps one db object; its rows are swapped per case.
for (const side of ["old", "new"]) {
  T.db[side] = {}
  routes[side] = (await import(bases[side] + ROUTE)).POST
}
const { finishing } = await import(bases.new + "lib/discovery-activity.mjs")
const load = (side, settled) => {
  const rows = make(settled)
  const links = rows.filter((_, i) => i % 4 === 0).map(row => ({ brand: "b1", user: "u1", id: row.id }))
    .concat(rows.filter((_, i) => i % 7 === 0).map(row => ({ brand: "b2", user: "u2", id: row.id })))
  Object.assign(T.db[side], fakeDb(rows, links))
}
const post = async (side, body) => {
  const res = await routes[side](new Request("https://app.test", { method: "POST", body: JSON.stringify(body) }))
  const text = await res.text()
  return { status: res.status, bytes: text.length, ...(text ? JSON.parse(text) : {}) }
}
// What DiscoveryPage does: search, check post dates in batches, search again. shown = results are on screen.
async function flow(side, f, page = 1, shown) {
  const body = { p: "", q: "", c: [], rate: "", e: false, v: false, min: "", max: "", days: "", views: "", g: "", brandId: "b1", page, ...f }
  let r = await post(side, side === "new" ? { ...body, checkFirst: true } : body)
  if (r.creators?.length && (side === "new" || !r.needsCheck?.length)) shown?.()
  if (!r.paused && r.needsCheck?.length) {
    const ids = [...r.needsCheck], batches = []
    while (ids.length) batches.push(ids.splice(0, 5))
    const worker = async () => { while (batches.length) await post(side, { ...body, checkIds: batches.shift() }) }
    await Promise.all([worker(), worker()])
    r = await post(side, body)
  }
  r.creators?.forEach(c => delete c.postsCheckedAt) // the time of the check itself
  return r
}

const mom = { q: "mom", c: ["nl"], min: "1000", max: "9999", e: true, days: "30" }
const cases = {
  empty: {}, keyword: { q: "mom" }, uppercase: { q: "MOM" }, "two words": { q: "mom life" }, partial: { q: "trav" }, "one letter": { q: "m" },
  username: { q: "@the_mom" }, special: { q: "fit.life" }, wildcard: { q: "a_b" }, "no match": { q: "zzzz" },
  instagram: { p: "Instagram" }, tiktok: { p: "TikTok" }, youtube: { p: "YouTube" }, country: { c: ["us"] }, countries: { c: ["nl", "gb"] },
  min: { min: "5000" }, max: { max: "4000" }, range: { min: "1000", max: "9999" }, gender: { g: "Female" }, rate: { rate: "3" }, views: { views: "800" },
  email: { e: true }, combined: { q: "mom", p: "Instagram", c: ["nl", "be"], g: "Female", e: true, rate: "1" },
}
let compared = 0
async function same(name, f, settled, page) {
  for (const side of ["old", "new"]) load(side, settled)
  const [before, after] = [await flow("old", f, page), await flow("new", f, page)]
  delete before.bytes; delete after.bytes
  assert.deepEqual(after, before, name)
  assert.ok(before.status === 200 && Array.isArray(before.creators), name)
  compared++
  return after
}

// Creators due for a refresh: nobody shown may break a filter by the outside APIs' numbers, and the page must be full if it can be.
let verified = 0
async function due(name, f) {
  load("old", false); load("new", false)
  const before = await flow("old", f)
  paid = 0
  const after = await flow("new", f)
  assert.equal(after.status, 200)
  const numbers = f.min || f.max || f.rate || f.views
  if (!numbers) assert.equal(after.total, before.total, name + ": total")
  assert.ok(after.creators.length === Math.min(30, after.total), name + ": page not full")
  assert.deepEqual(after.creators, [...after.creators].sort((a, b) => b.followers - a.followers || (a.id < b.id ? -1 : 1)), name + ": order")
  if (numbers) for (const c of after.creators) {
    const n = Number(c.id.slice(1))
    if (c.platform === "YouTube") continue // no lookup exists for these
    if (c.needsFollowers && (paid === 30)) continue // the page's follow-up request checks these
    const row = T.db.new.rows.find(row => row.id === c.id)
    assert.ok(!c.needsFollowers && row.stats_checked_at > now - DAY, name + ": shown unchecked " + c.id)
    if (row.stats_checked_at < now - DAY / 12) assert.equal(c.followers, real(n), name)
    assert.ok(c.followers >= Number(f.min || 0) && c.followers <= Number(f.max || Infinity), name + ": outside the range " + c.id)
    assert.ok(!f.rate || c.engagementRate == null || c.engagementRate >= Number(f.rate), name + ": rate " + c.id)
    assert.ok(!f.views || c.avgViews == null || c.avgViews >= Number(f.views), name + ": views " + c.id)
  }
  await finishing()
  assert.equal([...T.db.new.locks.values()].filter(l => !l.holder.startsWith("retry:")).length, 0, name + ": claims left behind")
  verified++
  return after
}

// The settings that are off by default (.env.example).
if (process.argv.includes("--options")) try {
  const fresh = row => row.posts_checked_at > Date.now() - 60000
  // Creators saved just outside the range are checked with Meta after the answer; ones well outside are left alone.
  load("new", false)
  const outside = T.db.new.rows.filter(r => r.platform === "Instagram" && !r.is_draft && !r.is_suspended && !(r.posts_checked_at > now - DAY))
  const was = new Map(outside.map(r => [r.id, r.follower_count]))
  paid = 0
  await flow("new", { p: "TikTok", min: "10000", max: "20000" })
  assert.ok(!outside.some(fresh))
  await flow("new", { min: "10000", max: "20000" })
  await lag(50); await finishing()
  const checked = outside.filter(fresh).map(r => was.get(r.id))
  assert.equal(checked.length, 5)
  assert.ok(checked.every(n => (n >= 8000 && n < 10000) || (n > 20000 && n <= 24000)), String(checked))
  // Checked an hour ago is too old within 10% of a searched limit, and fine elsewhere.
  load("new", true); paid = 0
  await flow("new", { p: "TikTok", min: "5000", max: "29000" })
  const near = paid
  load("new", true); paid = 0
  await flow("new", { p: "TikTok", min: "5000", max: "60000" })
  assert.deepEqual([near > 0, paid], [true, 0])
  // Always wait: a plain search shows checked numbers straight away.
  load("new", false); paid = 0
  const plain = await flow("new", { p: "TikTok" })
  assert.ok(paid > 0 && paid <= 30 && plain.creators.every(c => !c.needsFollowers || paid === 30))
  console.log("discovery-search options ok")
} finally { rmSync(temp, { recursive: true, force: true }) }
else if (process.argv.includes("--niches")) try {
  // ── Equivalent niches ──
  const labels = ["Cooking", "Cooking Enthusiast", "Cooking Enthusiasts", "cooking enthusiast", "Cooking • Parenting • Lifestyle", "Home Cooking", "Restaurant Reviews", "Homecooks", "Home Cook", "Home Cooks"]
  const kitchen = settled => { load("new", settled); T.db.new.rows.forEach((row, i) => { if (i % 3 === 0) row.niche = labels[(i / 3) % labels.length] }) }
  const spellings = ["Cooking", "cooking", "COOKING", "  cooking  ", "Cooking Enthusiast", "Cooking Enthusiasts", "Cooking   Enthusiast", "ｃooking", "Homecooks", "home cook", "Home Cooks"]
  const filters = [{}, { c: ["us"], e: true }, { c: ["nl"], min: "1000", max: "10000", e: true, days: "30" }, { p: "TikTok", rate: "3" }]
  for (const f of filters) for (const settled of [true, false]) for (const page of [1, 2]) {
    let first
    for (const q of spellings) {
      kitchen(settled)
      const r = await flow("new", { ...f, q }, page)
      await finishing()
      delete r.bytes
      first ??= r
      assert.deepEqual(r, first, q + " differs from Cooking")
      assert.equal(new Set(r.creators.map(c => c.id)).size, r.creators.length)
    }
    assert.ok(first.total > 0, "no cooking creators to compare")
  }
  kitchen(true)
  const everyone = async q => {
    const found = []
    for (let page = 1, total = 1; found.length < total; page++) { const r = await flow("new", { q }, page); total = r.total; found.push(...r.creators); if (!r.creators.length) break }
    return found.map(c => c.tags)
  }
  const tags = await everyone("Cooking Enthusiasts")
  assert.ok(["Cooking", "Cooking Enthusiast", "Cooking • Parenting • Lifestyle", "Home Cooking", "Homecooks", "Home Cook", "Home Cooks"].every(tag => tags.includes(tag)) && !tags.includes("Restaurant Reviews"))
  // Narrower niches, usernames and unknown words search as before.
  assert.ok((await everyone("Home Cooking")).every(tag => tag === "Home Cooking"))
  assert.ok((await everyone("Parenting")).every(tag => tag.includes("Parenting")))
  T.db.new.rows[1].handle = "cooking enthusiast"
  assert.equal((await flow("new", { q: "@cooking enthusiast" })).creators.filter(c => c.handle === "cooking enthusiast").length, 1)
  assert.ok((await everyone("@cooking enthusiast")).every(tag => tag !== "Cooking"))
  // Aliases asked for at the same moment share one read.
  dbMs = 5; T.db.new.stats.scans = 0
  await Promise.all(["Cooking", "Cooking Enthusiast", "cooking enthusiasts", "Homecooks", "Home Cook", "home cooks"].map(q => post("new", { q, page: 1 })))
  assert.equal(T.db.new.stats.scans, 2)
  dbMs = 0
  const { GET } = await import(bases.new + "app/api/discovery/suggestions/route.ts")
  const suggest = async q => (await GET(new Request("https://app.test/?q=" + encodeURIComponent(q)))).json()
  T.db.new.rows[1].handle = "cookin.em"
  for (const q of ["Cooking", "Cooking Enthusiast", "cooking   enthusiasts", "Homecooks", "home cook", "Home  Cooks"]) {
    const list = await suggest(q)
    assert.deepEqual(list.filter(s => /^(cooking( enthusiasts?)?|home ?cooks?)$/i.test(s)), ["Cooking"], q)
    assert.equal(new Set(list).size, list.length)
  }
  assert.ok((await suggest("cookin")).includes("@cookin.em"))
  assert.deepEqual(await suggest("home cook"), ["Cooking", "Home Cooking"])
  assert.deepEqual(await suggest("home cooki"), ["Home Cooking"])
  assert.ok((await suggest("@cookin")).every(s => s.startsWith("@")))

  // ── Account health: confirmed deleted and suspended accounts leave searches, totals, pages and suggestions ──
  const before = await flow("new", { q: "cooking" })
  const gone = before.creators.slice(0, 3)
  const health = status => T.db.new.rows.forEach(row => { row.health = gone.some(c => c.id === row.id) ? { status, next_check_at: null } : null })
  const search = () => flow("new", { q: "cooking" })
  health("DELETED")
  assert.deepEqual((await search()).creators.map(c => c.id), before.creators.map(c => c.id), "off: nothing changes")
  process.env.DISCOVERY_HEALTH = "1"
  for (const status of ["DELETED", "SUSPENDED"]) {
    health(status)
    const after = await search(), next = await flow("new", { q: "cooking" }, 2)
    assert.equal(after.total, before.total - 3)
    assert.equal(after.creators.length, 30, "replaced by the next ones")
    assert.ok(![...after.creators, ...next.creators].some(c => gone.some(g => g.id === c.id)))
    assert.equal(new Set([...after.creators, ...next.creators].map(c => c.id)).size, after.creators.length + next.creators.length)
  }
  for (const status of ["UNAVAILABLE", "PENDING_VERIFICATION", "PRIVATE", "ACTIVE", "UNKNOWN"]) { health(status); assert.equal((await search()).total, before.total, status) }
  process.env.DISCOVERY_HIDE_UNAVAILABLE = "1"
  health("UNAVAILABLE"); assert.equal((await search()).total, before.total - 3)
  health("ACTIVE"); assert.equal((await search()).total, before.total, "back as soon as it is reachable")
  T.db.new.rows.push({ ...T.db.new.rows.find(row => row.id === gone[0].id), id: "zz", handle: "zzgone1", health: { status: "DELETED" } })
  assert.deepEqual(await suggest("@zzgone"), [])
  delete process.env.DISCOVERY_HIDE_UNAVAILABLE; delete process.env.DISCOVERY_HEALTH
  console.log("discovery-search niches and account health ok")
} finally { rmSync(temp, { recursive: true, force: true }) }
else if (!process.argv.includes("--bench")) try {
  for (const [name, f] of Object.entries(cases)) {
    await same(name, f, true)
    await due(name, f)
    await same(name + ", page 2", f, true, 2)
  }
  for (const page of [3, 40, 9999]) await same("page " + page, {}, true, page)
  for (const days of ["7", "14", "30", "60", "90"]) await same("last post " + days, { days }, true)
  await same("mom", mom, true)
  const found = await due("mom", mom)
  assert.ok(found.total > 0 && found.total < 30, "the mom case should be a narrow, non-empty search: " + found.total)
  // Only numbers that decide a match are waited for; the page's follow-up request updates the rest.
  load("new", false); calls = 0
  const plain = await flow("new", { p: "Instagram" })
  assert.equal(calls, 0)
  const waitingIds = plain.creators.filter(c => c.needsFollowers).map(c => c.id).slice(0, 6)
  const patch = await post("new", { followerIds: waitingIds })
  assert.deepEqual(waitingIds.map(id => patch.followers[id]), waitingIds.map(id => real(Number(id.slice(1)))))
  assert.equal(calls, 6)
  // Last post: confirmed matches come back before any post check; with none confirmed, only the ids to check do.
  load("new", false); calls = 0
  const first = await post("new", { p: "Instagram", days: "30", checkFirst: true })
  assert.ok(first.creators.length && first.needsCheck.length === 30 && calls === 0)
  assert.ok(first.creators.every(c => new Date(c.lastPostAt) >= now - 30 * DAY))
  T.db.new.rows.forEach(row => { row.last_post_at = null })
  const none = await post("new", { p: "Instagram", days: "30", checkFirst: true })
  assert.ok(!none.creators && none.needsCheck.length === 30)
  load("new", false); calls = 0
  await post("new", { followerIds: waitingIds })
  // Fresh creators can't be forced into another paid lookup, and a repeated search spends nothing.
  await post("new", { followerIds: waitingIds })
  assert.equal(calls, 6)
  const range = { p: "Instagram", min: "1000", max: "9999" }
  let settledPage, spent = paid
  do {
    settledPage = await flow("new", range)
    assert.ok(paid - spent <= 30, "one search never looks up more than one page of creators")
    spent = paid
  } while (settledPage.creators.some(c => c.needsFollowers))
  await flow("new", range)
  assert.equal(paid, spent)
  // More lookups at once than the limit allows: everyone still gets one, and all three searches answer.
  apiMs = 20
  const crowd = [{ p: "Instagram", c: ["nl"] }, { p: "Instagram", c: ["us"] }, { p: "TikTok" }]
  load("new", false)
  for (const r of await Promise.all(crowd.map(f => flow("new", { ...f, min: "1000", max: "9999" }))))
    assert.ok(r.creators.length === Math.min(30, r.total) && r.creators.every(c => c.followers >= 1000 && c.followers <= 9999) && r.creators.some(c => !c.needsFollowers))
  apiMs = 0
  // Pages don't repeat or lose creators.
  load("new", true)
  const seen = []
  for (let page = 1, total = 1; seen.length < total; page++) {
    const r = await flow("new", { c: ["us"] }, page)
    total = r.total; seen.push(...r.creators.map(c => c.id))
    assert.ok(r.creators.length, "ran out of pages early")
  }
  assert.equal(new Set(seen).size, seen.length)
  // Bad input is refused the same way.
  for (const bad of [{ days: 5 }, { min: 9, max: 1 }, { page: 0 }, { rate: -1 }, { v: true }, { followerIds: [] }, { days: 7, checkIds: [] }])
    assert.deepEqual(await post("new", bad), await post("old", bad))
  // Two brands searching the same thing at once share the reads but not their list marks.
  const queue = ["u1", "u2"]
  T.session = () => user(queue.shift())
  load("new", true)
  dbMs = 5
  const q = { q: "mom", page: 1 }
  T.db.new.stats.scans = 0
  const [a, b] = await Promise.all([post("new", { ...q, brandId: "b1" }), post("new", { ...q, brandId: "b2" })])
  assert.deepEqual(a.creators.map(c => c.id), b.creators.map(c => c.id))
  assert.equal(T.db.new.stats.scans, 2, "one shared page read and count")
  const marks = r => r.creators.filter(c => c.inList).map(c => Number(c.id.slice(1)))
  assert.ok(marks(a).length && marks(a).every(n => n % 4 === 0) && marks(b).length && marks(b).every(n => n % 7 === 0))
  // Someone else's brand shows no list marks; signed out gets nothing.
  T.session = () => user("u2")
  assert.equal(marks(await post("new", { ...q, brandId: "b1" })).length, 0)
  T.session = () => null
  assert.equal((await post("new", q)).status, 401)
  // Full database: a retryable 503, and the failure isn't remembered.
  T.session = () => user()
  const count = T.db.new.influencer.count
  T.db.new.influencer.count = async () => { throw new Error("Timed out fetching a new connection") }
  assert.equal((await post("new", q)).status, 503)
  T.db.new.influencer.count = count
  assert.equal((await post("new", q)).status, 200)
  const { shared, sharedSize } = await import(bases.new + "lib/discovery-cache.mjs")
  assert.equal(sharedSize(), 0)
  // A read that never answers holds up later searches for 10 seconds at most.
  shared("stuck", () => new Promise(() => {}))
  const clock = Date.now
  Date.now = () => clock() + 11000
  assert.equal(await shared("stuck", async () => "fresh"), "fresh")
  Date.now = clock
  console.log("discovery-search ok:", compared, "searches identical,", verified, "with due creators verified")
} finally { rmSync(temp, { recursive: true, force: true }) }
else try {
  // Simulated delays, so only the before/after difference means anything, not the absolute times.
  dbMs = 20; apiMs = 300
  const table = []
  // ms = until results show; the counts include the page's own follow-up requests for rows still due.
  const measure = async (name, side, settled, f, page = 1, before = 1, users = 1) => {
    load(side, settled)
    for (let i = 1; i < before; i++) await visit(side, f, page)
    if (before > 1) Object.assign(T.db[side].stats, { queries: 0, scans: 0, writes: 0 })
    calls = paid = 0
    const start = performance.now()
    let ms = 0
    await Promise.all(Array.from({ length: users }, () => visit(side, f, page, () => { ms = Math.max(ms, performance.now() - start) })))
    if (side === "new") await finishing()
    const { queries, scans, writes } = T.db[side].stats
    table.push({ case: name, side, ms: Math.round(ms), queries, scans, writes, paid, meta: calls - paid })
    if (process.argv.includes("--verbose")) console.log(table.at(-1))
  }
  const visit = async (side, f, page, shown) => {
    let seen = false
    const once = () => { if (!seen) shown?.(); seen = true }
    const r = await flow(side, f, page, once)
    once()
    const ids = r.creators.filter(c => c.needsFollowers).map(c => c.id)
    const worker = async () => { while (ids.length) await post(side, { followerIds: ids.splice(0, 6) }) }
    await Promise.all([worker(), worker()])
  }
  // Creators without a photo get one downloaded and stored, like the live app.
  photoMs = 600
  Object.assign(process.env, { CLOUDINARY_CLOUD_NAME: "x", CLOUDINARY_API_KEY: "x", CLOUDINARY_API_SECRET: "x" })
  console.warn = () => {} // the slow-search log would drown the table
  for (const side of ["old", "new"].filter(side => !process.argv.includes("--only-" + (side === "old" ? "new" : "old")))) {
    const ig = { p: "Instagram" }, range = { ...ig, min: "1000", max: "9999" }
    await measure("keyword, all fresh", side, true, ig)
    await measure("keyword, due", side, false, { ...ig, q: "mom" })
    await measure("keyword, due, page 2", side, false, { ...ig, q: "mom" }, 2)
    await measure("1K-10K, due", side, false, range)
    await measure("1K-10K, repeated", side, false, range, 1, 3)
    await measure("last 30 days, due", side, false, { ...ig, days: "30" })
    await measure("mom case, due", side, false, mom)
    await measure("100 at once, all fresh", side, true, { q: "mom" }, 1, 1, 100)
    await measure("100 at once, due", side, false, range, 1, 1, 100)
  }
  console.table(table.sort((x, y) => x.case.localeCompare(y.case) || (x.side < y.side ? 1 : -1)))
} finally { rmSync(temp, { recursive: true, force: true }) }
