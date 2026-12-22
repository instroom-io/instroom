// ─── No post: Late vs Lost (INS-015) ─────────────────────────────────────────
// No post is NOT final. A card in the No post column is one of two things:
//
//   • Late  — no post yet, under 90 days since delivery. Still watched: a post
//             (detected or added by hand) moves it to Posted.
//   • Lost  — 90+ days since delivery with no post. Set by the daily cron
//             (runNoPostLost), counted as a loss in Analytics. A post still
//             moves it to Posted.
//
// Lost is STORED (product_details.noPostLost), not computed on the fly, so the
// loss count only changes when the cron marks a card or a post comes in, and
// Analytics, the board and exports all read the same answer.
//
// Client-safe: no server imports.

/** Days after delivery before a missing post counts as No post (cron + per-platform flag). */
export const NO_POST_AFTER_DAYS = 10
export const NO_POST_LOST_DAYS = 90
export const NO_POST_LOST_ACTION = "posttracker.no_post_lost"

const DAY_MS = 24 * 60 * 60 * 1000

export type NoPostState = "Late" | "Lost"

function validDate(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v
  if (typeof v !== "string" || !v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

/**
 * When the No post clock started: the delivery date the card was carried in
 * with. Manual moves store it as noPostSince, the 10-day rule as
 * autoNoPost.deliveredSince; delivered_at is the fallback.
 */
export function noPostClockStart(
  details: Record<string, unknown>,
  deliveredAt: Date | string | null | undefined
): Date | null {
  const auto = details.autoNoPost && typeof details.autoNoPost === "object"
    ? (details.autoNoPost as Record<string, unknown>).deliveredSince
    : null
  return validDate(details.noPostSince) ?? validDate(auto) ?? validDate(deliveredAt)
}

/** Whole days since the clock started, or null when the start is unknown. */
export function noPostDays(start: Date | null, now: Date = new Date()): number | null {
  if (!start) return null
  return Math.max(0, Math.floor((now.getTime() - start.getTime()) / DAY_MS))
}

export function isNoPostLost(details: Record<string, unknown>): boolean {
  return details.closedStatus === "No post" && !!details.noPostLost && typeof details.noPostLost === "object"
}

export function noPostState(details: Record<string, unknown>): NoPostState {
  return isNoPostLost(details) ? "Lost" : "Late"
}

/**
 * Keep the No post markers right when a person moves a card between Post
 * Tracker columns. Entering No post starts the clock from the delivery date
 * (or now, if it never reached Delivered); leaving it clears every marker.
 * Mutates `details`; call before closedStatus is overwritten.
 */
export function updateNoPostMarkers(
  details: Record<string, unknown>,
  to: string,
  deliveredStart: Date | null,
  now: Date = new Date()
): void {
  const from = details.closedStatus
  if (from === to) return
  delete details.autoNoPost
  delete details.noPostLost
  delete details.noPostSince
  if (to === "No post") details.noPostSince = (deliveredStart ?? now).toISOString()
}

/** Cleared when a post lands on the card. */
export function clearNoPostMarkers(details: Record<string, unknown>): void {
  delete details.autoNoPost
  delete details.noPostLost
  delete details.noPostSince
}

export const LATE_TOOLTIP = "No post yet. Still being watched. A post moves it to Posted."
export const LOST_TOOLTIP = "No post 90+ days after delivery. Counted as a loss. A post still moves it to Posted."
