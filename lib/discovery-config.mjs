// Discovery refresh settings, all optional (see .env.example). The defaults are the intervals Discovery already used.
const number = (name, fallback) => {
  const raw = process.env[name]?.trim()
  const value = Number(raw)
  return raw && Number.isFinite(value) && value >= 0 ? value : fallback
}
const HOUR = 3600000

// Followers, engagement, views and photo come from one Instroom API call, so they share one age (stats_checked_at).
// Each Instagram lookup costs 2 of the monthly RapidAPI calls, shared with the Chrome extension: shorter means more spend.
export const STATS_FRESH_MS = number("DISCOVERY_STATS_REFRESH_HOURS", 72) * HOUR
// Latest posts (posts_checked_at) come from Meta: free, but rate-limited.
export const POSTS_FRESH_MS = number("DISCOVERY_POSTS_REFRESH_HOURS", 24) * HOUR
// Creators within 10% of a searched limit can be due sooner than the rest. 0 = off, as it means more paid lookups.
export const NEAR_LIMIT_MS = number("DISCOVERY_NEAR_LIMIT_REFRESH_HOURS", 0) * HOUR
// The age from which a creator can be due at all.
export const SOONEST_MS = NEAR_LIMIT_MS > 0 ? Math.min(NEAR_LIMIT_MS, STATS_FRESH_MS) : STATS_FRESH_MS
// After a search with a follower range, check this many due Instagram creators saved up to 20% outside it (Meta only). 0 = off.
export const EDGE_LOOKUPS = Math.min(number("DISCOVERY_EDGE_LOOKUPS", 0), 30)
// 1 = every search waits for stats lookups, not only searches with a followers, engagement or views filter.
export const ALWAYS_WAIT = process.env.DISCOVERY_ALWAYS_WAIT === "1"

/** Fresh, or due for a stats lookup. `values` are [saved value, searched limit] pairs that decide the match.
 * @param {{ stats_checked_at?: Date | null }} row
 * @param {[number, number][]} [values] */
export function statsFresh(row, values = []) {
  if (!row.stats_checked_at) return false
  const near = values.some(([value, limit]) => Math.abs(value - limit) <= limit * 0.1)
  return row.stats_checked_at.getTime() > Date.now() - (near ? SOONEST_MS : STATS_FRESH_MS)
}
