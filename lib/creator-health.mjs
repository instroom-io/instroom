// Whether a creator's account can still be reached (InfluencerHealth), learned from the lookups Discovery makes anyway.
// Off until DISCOVERY_HEALTH=1, which needs the 20261226_influencer_health migration.
//
// What the APIs can prove (none of them reports "deleted" or "suspended"):
//   Instroom API  404, or a 502 naming an upstream 404 → not found. An upstream 401/403 → private or restricted.
//   Meta          an answer → a reachable professional account, with its id. "Nothing" → may simply be a personal account.
// So lookups set ACTIVE, PRIVATE, PENDING_VERIFICATION, UNAVAILABLE and UNKNOWN; DELETED and SUSPENDED are only set by a person
// (scripts/creator-health.mjs).
const HOUR = 3600000, DAY = 24 * HOUR
const on = name => process.env[name] === "1"
const days = name => Math.max(0, Number(process.env[name]) || 0)

export const healthOn = () => on("DISCOVERY_HEALTH")
// Hours to wait after the 1st, 2nd, 3rd… time an account isn't found; the last one repeats.
const waits = (process.env.DISCOVERY_HEALTH_RETRY_HOURS || "").split(",").map(Number).filter(n => n > 0)
const RETRY_HOURS = waits.length ? waits : [6, 24, 72, 168, 720]
// Not found this many times, each after its wait, before an account counts as unavailable.
const UNAVAILABLE_AFTER = 4
const PRIVATE_RECHECK_MS = 7 * DAY
// Meta's ids are only comparable within one Meta app: change this when the app behind the access token is replaced.
const idScope = () => process.env.DISCOVERY_META_ID_SCOPE || "meta"
export const creatorId = profile => /^\d{1,40}$/.test(profile?.id ?? "") ? idScope() + ":" + profile.id : null

// ── Posting activity ────────────────────────────────────────────────────────
// [name, posted at most this many days ago, days between background refreshes]
export const ACTIVITY = [
  ["HIGHLY_ACTIVE", 7, 1], ["ACTIVE", 30, 1], ["LESS_ACTIVE", 60, 3], ["OCCASIONALLY_ACTIVE", 90, 7],
  ["INACTIVE", 180, 14], ["DORMANT", 365, 30], ["LONG_TERM_INACTIVE", Infinity, 60],
]

/** Worked out when needed, never stored, so it can't go out of date.
 * A saved recent post is proof by itself. An old one only says something if Meta confirmed it was still the latest.
 * @param {Date | null} [lastPostAt]
 * @param {Date | null} [verifiedAt] */
export function activityOf(lastPostAt, verifiedAt, now = Date.now()) {
  const age = lastPostAt ? (now - lastPostAt.getTime()) / DAY : NaN
  if (!(age >= 0)) return "UNKNOWN"
  const [name, , every] = ACTIVITY.find(([, max]) => age <= max)
  if (age <= 30) return name
  return verifiedAt && now - verifiedAt.getTime() <= 2 * every * DAY ? name : "UNKNOWN"
}

// No post date is known for personal and TikTok accounts, and none may ever come: active creators go first.
const UNKNOWN_DAYS = 7
/** Background refreshes: creators who post less are due less often, and never sooner than `soonest`.
 * @param {string} field
 * @param {number} soonest */
export function dueByActivity(field, soonest, now = Date.now()) {
  const before = every => ({ OR: [{ [field]: null }, { [field]: { lt: new Date(now - Math.max(every * DAY, soonest)) } }] })
  let from = 0
  return { OR: [
    { last_post_at: null, ...before(UNKNOWN_DAYS) },
    ...ACTIVITY.map(([, max, every]) => {
      const posted = { ...(from ? { lt: new Date(now - from * DAY) } : {}), ...(max < Infinity ? { gte: new Date(now - max * DAY) } : {}) }
      from = max
      return { last_post_at: posted, ...before(every) }
    }),
  ] }
}

// ── Account status ──────────────────────────────────────────────────────────
export const REACHABLE = ["ACTIVE", "UNKNOWN"]
// Set by a person only.
const CONFIRMED = ["DELETED", "SUSPENDED"]
/** No paid lookups for this account now: it waits for its next check, or a person confirmed that it is gone. */
export const resting = (health, now = Date.now()) =>
  !!health && !REACHABLE.includes(health.status) && !(health.next_check_at && health.next_check_at.getTime() <= now)

/** The new state after a lookup, or null when nothing should change.
 * @param {any} health the saved state, if any
 * @param {"ok" | "private" | "missing" | "doubtful" | "unproven" | "reused" | "unlisted"} outcome */
export function nextHealth(health, outcome, now = new Date()) {
  const wait = ms => new Date(now.getTime() + ms)
  const fine = { failures: 0, checked_at: now, unavailable_since: null, deletion_confirmed_at: null }
  if (outcome === "ok") return { ...fine, status: "ACTIVE", status_reason: null, last_ok_at: now, next_check_at: null }
  // Only a person can say an account is gone, and only a reachable account undoes that.
  if (CONFIRMED.includes(health?.status)) return { checked_at: now, next_check_at: null }
  // Private doesn't prove that the same account is back.
  if (outcome === "private" && health?.status === "UNAVAILABLE") return { checked_at: now, next_check_at: wait(PRIVATE_RECHECK_MS) }
  if (outcome === "private") return { ...fine, status: "PRIVATE", status_reason: "private_or_restricted", next_check_at: wait(PRIVATE_RECHECK_MS) }
  // Meta has nothing for it, which is also what a personal account looks like.
  if (outcome === "unlisted") return health ? null : { status: "UNKNOWN", status_reason: "not_on_meta", checked_at: now }
  if (outcome === "reused") return { status: "UNAVAILABLE", status_reason: "username_reused", failures: UNAVAILABLE_AFTER,
    checked_at: now, unavailable_since: health?.unavailable_since ?? now, next_check_at: wait(RETRY_HOURS.at(-1) * HOUR) }
  // Searches may look sooner than planned; only checks that waited their turn count.
  if (health?.next_check_at > now) return null
  const after = failures => wait(RETRY_HOURS[Math.min(failures, RETRY_HOURS.length) - 1] * HOUR)
  const reason = other => ["renamed", "username_reused"].includes(health?.status_reason) ? health.status_reason : other
  // Nothing learned, but an account already in doubt waits again, or every run would pay to ask about it.
  if (outcome === "doubtful" || outcome === "unproven") return !health || REACHABLE.includes(health.status) ? null
    : { next_check_at: after(Math.max(health.failures, 1)), ...(outcome === "unproven" ? { status_reason: reason("identity_unproven") } : {}) }
  const failures = (health?.failures ?? 0) + 1
  return { status: failures >= UNAVAILABLE_AFTER || health?.status === "UNAVAILABLE" ? "UNAVAILABLE" : "PENDING_VERIFICATION",
    status_reason: reason("not_found"), failures, checked_at: now, unavailable_since: health?.unavailable_since ?? now, next_check_at: after(failures) }
}

// "Not found" and "private" only count while the same API is also finding accounts: at least as many as it isn't, over its last
// 50 answers of the past hour. In an outage that reads like either, nothing changes; those are simply checked again later.
const answers = new Map()
export function trusted(platform, found, share = 0.5, now = Date.now()) {
  const key = platform.toLowerCase()
  const recent = [...(answers.get(key) || []), { found, now }].filter(a => now - a.now < HOUR).slice(-50)
  answers.set(key, recent)
  return recent.filter(a => a.found).length >= recent.length * share
}

/** Saved states of these creators. Null when they can't be read: that isn't "never checked", so then nobody may be looked up.
 * @returns {Promise<Map<string, any> | null>} */
export async function healthOf(db, ids) {
  if (!healthOn() || !ids.length) return new Map()
  try {
    return new Map((await db.influencerHealth.findMany({ where: { influencer_id: { in: ids } } })).map(h => [h.influencer_id, h]))
  } catch (error) {
    console.warn("[discovery] creator health unavailable:", error?.code || error?.name)
    return null
  }
}

/** Saves what a lookup said about the account. Never fails the lookup.
 * @param {any} db
 * @param {string} id
 * @param {any} health
 * @param {Parameters<typeof nextHealth>[1]} outcome
 * @param {{ platformId?: string | null, postsVerified?: boolean }} [found]
 * @returns {Promise<boolean>} true when the account now waits for its next check */
export async function saveHealth(db, id, health, outcome, { platformId, postsVerified } = {}) {
  if (!healthOn()) return false
  // The same guard for ids: when most differ, the Meta app behind the token was replaced, not everyone's account.
  if (outcome === "ok" && platformId && platformId === health?.platform_creator_id) trusted("meta ids", true)
  if (outcome === "reused" && !trusted("meta ids", false, 0.9)) {
    console.warn("[discovery] a Meta account id changed but few others matched yet; not recorded. New Meta app? See DISCOVERY_META_ID_SCOPE")
    return false
  }
  const next = nextHealth(health, outcome)
  if (!next) return false
  const data = { ...next, ...(outcome === "ok" && platformId ? { platform_creator_id: platformId } : {}), ...(postsVerified ? { posts_verified_at: new Date() } : {}) }
  try {
    // The same account id under two usernames: the unreachable one was renamed. Only noted, never merged.
    const account = data.platform_creator_id ?? health?.platform_creator_id
    if (account && outcome === "ok" && account !== health?.platform_creator_id)
      await db.influencerHealth.updateMany({ where: { platform_creator_id: account, influencer_id: { not: id }, status: { in: ["PENDING_VERIFICATION", "UNAVAILABLE"] } },
        data: { status_reason: "renamed" } })
    if (account && outcome === "missing" && await db.influencerHealth.findFirst({ where: { platform_creator_id: account, influencer_id: { not: id }, status: "ACTIVE" }, select: { influencer_id: true } }))
      data.status_reason = "renamed"
    // A person or another lookup may have changed the state since `health` was read. A person's decision always stands. Seeing the
    // account overrules everything else except that the username was just found to be someone else's; other answers give way.
    const unchanged = outcome !== "ok" ? { checked_at: health?.checked_at ?? null }
      : health?.status_reason === "username_reused" ? {} : { OR: [{ status_reason: null }, { status_reason: { not: "username_reused" } }] }
    const saved = outcome === "ok" || health ? await db.influencerHealth.updateMany({
      where: { influencer_id: id, status: CONFIRMED.includes(health?.status) ? health.status : { notIn: CONFIRMED }, ...unchanged }, data }) : null
    if (!saved?.count) await db.influencerHealth.createMany({ data: [{ influencer_id: id, ...data }], skipDuplicates: true })
    return !!data.next_check_at
  } catch (error) {
    console.warn("[discovery] creator health not saved:", error?.code || error?.name)
    return false
  }
}

/** Is this answer about the same account as before? Usernames get reused.
 * "yes"; "no" = another account has the username now; "unproven" = it was gone, and nothing proves who is back.
 * An account a person confirmed gone only comes back by itself with the same id; otherwise a person restores it.
 * shortcut: an active account whose id Meta can't give right now (paused, or turned personal) is taken to be the same one.
 * shortcut: an unavailable account without a saved id (all of TikTok) comes back as whoever has the username now; needs a TikTok id. */
export function sameAccount(health, platformId) {
  const saved = health?.platform_creator_id
  if (!saved || !saved.startsWith(idScope() + ":")) return CONFIRMED.includes(health?.status) ? "unproven" : "yes"
  if (platformId) return platformId === saved ? "yes" : "no"
  return REACHABLE.includes(health.status) || health.status === "PRIVATE" ? "yes" : "unproven"
}

/** Which creators Discovery may show. Confirmed deleted and suspended accounts never; the rest only when switched on. */
export function visible(now = Date.now()) {
  if (!healthOn()) return {}
  const hidden = [...CONFIRMED, ...(on("DISCOVERY_HIDE_UNAVAILABLE") ? ["UNAVAILABLE"] : [])]
  const idle = days("DISCOVERY_HIDE_INACTIVE_DAYS")
  return { AND: [
    { OR: [{ health: { is: null } }, { health: { is: { status: { notIn: hidden } } } }] },
    ...(idle ? [{ OR: [{ last_post_at: null }, { last_post_at: { gte: new Date(now - idle * DAY) } },
      { health: { is: null } }, { health: { is: { posts_verified_at: null } } },
      // Checked too long ago to call anyone inactive (twice the longest refresh interval).
      { health: { is: { posts_verified_at: { lt: new Date(now - 120 * DAY) } } } }] }] : []),
  ] }
}
/** Creators the background job may spend a lookup on. */
export const notResting = (now = new Date()) => !healthOn() ? {} : { AND: [{ OR: [{ health: { is: null } },
  { health: { is: { status: { in: REACHABLE } } } }, { health: { is: { next_check_at: { lte: now } } } }] }] }

/** What a person decided about one account: "DELETED", "SUSPENDED", or "RESTORE" to have it checked again from scratch,
 * without holding it to the account id saved before. Lists, campaigns and the creator's saved data are never touched.
 * @returns {Promise<boolean>} false when there is no such creator */
export async function decide(db, id, decision, now = new Date()) {
  if (!await db.influencer.findUnique({ where: { id }, select: { id: true } })) return false
  // checked_at makes a lookup that is still running drop its answer.
  const data = decision === "RESTORE"
    ? { checked_at: now, status: "PENDING_VERIFICATION", status_reason: "restored_by_person", platform_creator_id: null, failures: 0, next_check_at: now, unavailable_since: null, deletion_confirmed_at: null }
    : { status: decision, status_reason: "confirmed_by_person", next_check_at: null, unavailable_since: now, deletion_confirmed_at: decision === "DELETED" ? now : null }
  await db.influencerHealth.upsert({ where: { influencer_id: id }, create: { influencer_id: id, ...data }, update: data })
  return true
}
