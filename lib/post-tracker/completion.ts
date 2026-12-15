// ─── Completed = every required post delivered (INS-037) ─────────────────────
// A creator is Completed once they've delivered every post they owe. Until
// INS-036 adds a "Posts required" field, the posts required are the card's
// deliverables (1 when it has none). Swap requiredPosts here when it lands.
//
// Client-safe: no server imports.

import { getDeliverableProgress } from "@/lib/deliverables"

export const ALL_POSTS_DELIVERED_SOURCE = "All posts delivered"

export type PostsProgress = { required: number; delivered: number; complete: boolean }

export function postsProgress(
  paidCollab: unknown,
  postUrl: string | null | undefined,
  ugcOnly = false,
  singleDriveLink?: string | null
): PostsProgress {
  const p = getDeliverableProgress(paidCollab, postUrl, ugcOnly)
  if (p.total > 0) return { required: p.total, delivered: p.posted, complete: p.complete }
  const has = Boolean((postUrl ?? "").trim()) || (ugcOnly && Boolean((singleDriveLink ?? "").trim()))
  return { required: 1, delivered: has ? 1 : 0, complete: has }
}

export const postsDeliveredLabel = (p: PostsProgress) =>
  `${p.delivered} of ${p.required} post${p.required === 1 ? "" : "s"} delivered`

/** Shown wherever a move to Completed is refused. */
export const completionBlockedMessage = (p: PostsProgress) =>
  `${postsDeliveredLabel(p)}. This creator moves to Completed after the last post.`
