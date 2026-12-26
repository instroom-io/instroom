// Background refresh for Discovery, so searches read saved data instead of waiting on APIs. The creator rows are the queue:
// whoever's saved numbers are too old is waiting, so nothing is lost when a run stops halfway.
// Latest posts come from Meta (Instagram); followers, engagement, views and photo from the Instroom API.
import { allowanceLeft, finishing, INSTAGRAM_RESERVE, instroomUnavailable, metaUnavailable, startRefresh } from "./discovery-activity.mjs"
import { dueByActivity, healthOn, notResting } from "./creator-health.mjs"
import { POSTS_FRESH_MS, STATS_FRESH_MS } from "./discovery-config.mjs"
import { claim, clearOldClaims, failedIds, release, renew } from "./discovery-lease.mjs"

const live = { is_draft: false, is_suspended: false }

// Accounts that weren't found or were private, once their wait is over (lib/creator-health.mjs).
async function recheck(db, platforms, select, limit) {
  if (!healthOn() || limit < 1 || !platforms.length) return []
  const failed = await failedIds(db, "stats:")
  const rows = await db.influencerHealth.findMany({
    where: { status: { in: ["PENDING_VERIFICATION", "UNAVAILABLE", "PRIVATE"] }, next_check_at: { lte: new Date() },
      influencer_id: { notIn: failed }, influencer: { is: { ...live, platform: { in: platforms } } } },
    orderBy: { next_check_at: "asc" }, take: limit, select: { influencer: { select } },
  })
  return rows.map(row => row.influencer)
}

// Creators who post less are due less often. In an audit: everyone due whose account was never checked.
// Creators on a brand's list first, a fifth of every run is kept for all the others. In both, those checked before go first, oldest
// first; a fifth is kept for the never checked, which are most of the table and would otherwise fill every run.
async function stale(db, platforms, field, select, maxAge, limit, { audit = false, skip = [] } = {}) {
  if (!limit || !platforms.length) return []
  const failed = await failedIds(db, field === "stats_checked_at" ? "stats:" : "posts:")
  const never = { health: { is: null } }
  const where = { ...live, id: { notIn: [...failed, ...skip] }, platform: { in: platforms }, ...(audit ? { AND: [
    { OR: [{ [field]: null }, { [field]: { lt: new Date(Date.now() - maxAge) } }] },
    // Meta (free) looks first; Instagram accounts it has nothing for are the ones worth a paid lookup.
    field === "posts_checked_at" ? never : { OR: [{ platform: "TikTok", ...never }, { health: { is: { status: "UNKNOWN" } } }] },
  ] } : { ...dueByActivity(field, maxAge), ...notResting() }) }
  const query = async (extra, take) => {
    if (take < 1) return []
    const [due, unseen] = await Promise.all([
      db.influencer.findMany({ where: { AND: [where, extra, { [field]: { not: null } }] }, orderBy: { [field]: "asc" }, take, select }),
      db.influencer.findMany({ where: { AND: [where, extra, { [field]: null }] }, take, select }),
    ])
    const kept = due.slice(0, take - Math.min(unseen.length, Math.floor(take * 0.2)))
    return [...kept, ...unseen.slice(0, take - kept.length)]
  }
  const listed = await query({ brandInfluencers: { some: {} } }, Math.max(1, Math.floor(limit * 0.8)))
  return [...listed, ...await query({ brandInfluencers: { none: {} } }, limit - listed.length)]
}

// Instagram stats spend the monthly calls: this job stops at twice the reserve searches stop at, so they always go first.
const spareCalls = async () => (await allowanceLeft()) >= 2 * INSTAGRAM_RESERVE

// These rows were picked because they are due, so their age isn't looked at again (0).
// Small batches, two at a time, so searches keep most of the API and database room.
async function run(db, rows, followersOnly, stop) {
  let done = 0
  const worker = async () => {
    while (rows.length && !stop()) {
      if (followersOnly && !await spareCalls()) rows.splice(0, rows.length, ...rows.filter(row => row.platform === "TikTok"))
      const batch = rows.splice(0, 5)
      await Promise.allSettled(startRefresh(db, batch, followersOnly, followersOnly ? 0 : undefined))
      done += batch.length
    }
  }
  await Promise.all([worker(), worker()])
  return done
}

/**
 * One run; null when another run is still going.
 * @param {any} db
 * @param {{ posts?: number, stats?: number, ms?: number, audit?: boolean }} [options] most creators to check per kind, and when to
 * stop starting new ones. audit = only creators whose account was never checked; stop and start it freely, the saved states are its place.
 */
export async function refreshStale(db, { posts = 200, stats = 200, ms = 200000, audit = false } = {}) {
  if (audit && !healthOn()) throw new Error("The audit needs DISCOVERY_HEALTH=1 and its migration.")
  // Without the claims table there is no telling whether another run is going.
  const turn = await claim(db, ["job"])
  if (!turn.held || !turn.mine.size) return null
  // Held for two minutes at a time, so a run that was killed doesn't block the next one for long.
  const alive = setInterval(() => renew(db, turn).catch(() => {}), 30000)
  try {
    const until = Date.now() + ms
    const late = () => Date.now() > until
    await clearOldClaims(db).catch(() => {})
    const spare = !instroomUnavailable() && await spareCalls()
    const platforms = spare ? ["Instagram", "TikTok"] : ["TikTok"]
    const statFields = { id: true, handle: true, platform: true, stats_checked_at: true, profile_image_url: true }
    // Up to a fifth of the stats lookups (never all of them) go to accounts waiting to be checked again.
    const againRows = audit || instroomUnavailable() ? [] : await recheck(db, platforms, statFields, Math.min(Math.ceil(stats * 0.2), stats - 1))
    const [postRows, statRows] = await Promise.all([
      metaUnavailable() ? [] : stale(db, ["Instagram"], "posts_checked_at", { id: true, handle: true, posts_checked_at: true, profile_image_url: true }, POSTS_FRESH_MS, posts, { audit }),
      instroomUnavailable() ? [] : stale(db, platforms, "stats_checked_at", statFields, STATS_FRESH_MS,
        stats - againRows.length, { audit, skip: againRows.map(row => row.id) }),
    ])
    const queued = { posts: postRows.length, stats: statRows.length, again: againRows.length }
    // One in five, spread out: "not found" only counts while the API is finding others.
    const mixed = []
    while (statRows.length || againRows.length) mixed.push(...statRows.splice(0, 4), ...againRows.splice(0, 1))
    const [postsChecked, statsChecked] = await Promise.all([
      run(db, postRows, false, () => late() || metaUnavailable()), run(db, mixed, true, () => late() || instroomUnavailable())])
    await finishing()
    return { queued, postsChecked, statsChecked, instagramStats: spare, metaPaused: metaUnavailable(), instroomPaused: instroomUnavailable() }
  } finally {
    clearInterval(alive)
    await release(db, turn)
  }
}
