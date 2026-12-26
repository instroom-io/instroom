// Who is looking up which creator, across every server instance, in the existing MonitoringLock table (key, holder, expires_at).
// A claim ends by itself, so a crashed instance never blocks a creator for long. If the table can't be used, lookups just run.
import { randomUUID } from "node:crypto"

const PREFIX = "dsc:"
const CLAIM_MS = 2 * 60000
const RETRY_MS = 30000
const RETRY_MAX_MS = 3600000
// A failed lookup leaves its key held as "retry:<times failed>" until it may be tried again.
const failures = row => Number(row.holder?.match(/^retry:(\d+)$/)?.[1]) || 0

/**
 * Claims the keys nobody holds. mine = look these up; busy = another instance is on it; the rest failed recently.
 * @param {any} db
 * @param {string[]} names
 */
export async function claim(db, names, ms = CLAIM_MS) {
  const holder = randomUUID()
  const keys = names.map(name => PREFIX + name)
  const open = { holder, mine: new Set(names), busy: /** @type {Set<string>} */ (new Set()), failed: /** @type {Map<string, number>} */ (new Map()), held: false }
  try {
    const now = new Date()
    const rows = await db.monitoringLock.findMany({ where: { key: { in: keys } } })
    const ended = rows.filter(row => row.expires_at <= now)
    // Only ended claims go, so two instances can't remove each other's new one.
    if (ended.length) await db.monitoringLock.deleteMany({ where: { key: { in: ended.map(row => row.key) }, expires_at: { lte: now } } })
    const live = new Map(rows.filter(row => row.expires_at > now).map(row => [row.key, row]))
    const free = keys.filter(key => !live.has(key))
    if (free.length) await db.monitoringLock.createMany({
      data: free.map(key => ({ key, holder, locked_at: now, expires_at: new Date(now.getTime() + ms) })), skipDuplicates: true })
    const won = free.length ? await db.monitoringLock.findMany({ where: { key: { in: free }, holder } }) : []
    const name = key => key.slice(PREFIX.length)
    const mine = new Set(won.map(row => name(row.key)))
    const cooling = key => live.has(key) && failures(live.get(key)) > 0
    return { holder, held: true, mine, busy: new Set(keys.filter(key => !mine.has(name(key)) && !cooling(key)).map(name)),
      failed: new Map(ended.map(row => [name(row.key), failures(row)])) }
  } catch (error) {
    console.warn("[discovery] claims unavailable:", error?.code || error?.name)
    return open
  }
}

/**
 * Ends the claims; the ones that failed wait 30s, 60s, 2 minutes… up to an hour (plus up to 20%, so they don't all return together).
 * @param {any} db
 * @param {Awaited<ReturnType<typeof claim>>} claimed
 * @param {string[]} [failed]
 */
export async function release(db, claimed, failed = []) {
  if (!claimed.held) return
  const { holder } = claimed
  const byCount = new Map()
  for (const name of failed) {
    const times = (claimed.failed.get(name) || 0) + 1
    byCount.set(times, [...(byCount.get(times) || []), PREFIX + name])
  }
  try {
    for (const [times, keys] of byCount) {
      const wait = Math.min(RETRY_MS * 2 ** (times - 1), RETRY_MAX_MS) * (1 + Math.random() / 5)
      await db.monitoringLock.updateMany({ where: { key: { in: keys }, holder }, data: { holder: "retry:" + times, expires_at: new Date(Date.now() + wait) } })
    }
    await db.monitoringLock.deleteMany({ where: { key: { in: [...claimed.mine].map(name => PREFIX + name) }, holder } })
  } catch (error) {
    console.warn("[discovery] claims not released:", error?.code || error?.name)
  }
}

/** Keeps a claim for another two minutes from now.
 * @param {any} db
 * @param {Awaited<ReturnType<typeof claim>>} claimed */
export const renew = (db, { holder, mine }) => db.monitoringLock.updateMany({
  where: { key: { in: [...mine].map(name => PREFIX + name) }, holder }, data: { expires_at: new Date(Date.now() + CLAIM_MS) } })

/**
 * Waits until other instances finish these, 20 seconds at most.
 * @param {any} db
 * @param {Set<string>} names
 */
export async function waitForOthers(db, names, ms = 20000) {
  const until = Date.now() + ms
  const keys = [...names].map(name => PREFIX + name)
  while (keys.length && Date.now() < until) {
    await new Promise(resolve => setTimeout(resolve, 1000))
    const left = await db.monitoringLock.findMany({ where: { key: { in: keys }, expires_at: { gt: new Date() } } }).catch(() => [])
    if (!left.some(row => !failures(row))) return
  }
}

/** Creators the background job leaves alone: their last lookup failed and its wait isn't over, or it failed 3 times in a row. Those
 * are left to searches until clearOldClaims forgets them, or accounts that no longer exist would fill every run.
 * shortcut: the newest 10,000, as MySQL allows 65,535 values per query; past that, join instead.
 * @param {any} db
 * @param {string} kind
 * @returns {Promise<string[]>} */
export async function failedIds(db, kind) {
  const rows = await db.monitoringLock.findMany({ where: { key: { startsWith: PREFIX + kind }, holder: { startsWith: "retry:" },
    OR: [{ expires_at: { gt: new Date() } }, { holder: { notIn: ["retry:1", "retry:2"] } }] },
    orderBy: { expires_at: "desc" }, take: 10000, select: { key: true } }).catch(() => [])
  return rows.map(row => row.key.slice((PREFIX + kind).length))
}

// A week after its last failure a creator counts as never failed, and the job tries it again.
/** @param {any} db */
export function clearOldClaims(db) {
  return db.monitoringLock.deleteMany({ where: { key: { startsWith: PREFIX }, expires_at: { lt: new Date(Date.now() - 7 * 24 * 3600000) } } })
}
