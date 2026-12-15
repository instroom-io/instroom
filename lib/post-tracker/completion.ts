// ─── Completed = every required post delivered (INS-037) ─────────────────────
// A creator is Completed once they've delivered every post they owe. With a
// deal (INS-036), the posts owed are its tagged deliverables, one per required
// post; bonus posts (untagged) don't count. Older deals: every deliverable
// (1 when there are none).
//
// Client-safe: no server imports.

import { getDeliverableProgress, getDeliverables } from "@/lib/deliverables"

export const ALL_POSTS_DELIVERED_SOURCE = "All posts delivered"

export type PostsProgress = { required: number; delivered: number; complete: boolean }

export function postsProgress(
  paidCollab: unknown,
  postUrl: string | null | undefined,
  ugcOnly = false,
  singleDriveLink?: string | null
): PostsProgress {
  const list = getDeliverables(paidCollab)
  if (list.some((d) => d.platform)) {
    let required = 0, delivered = 0
    // Deal slots carry their own links: the row-level Post URL may be a bonus
    // post, so it doesn't stand in for slot 1 here.
    for (const d of list) {
      if (!d.platform) continue
      required++
      if ((d.postUrl ?? "").trim() || (ugcOnly && (d.driveLink ?? "").trim())) delivered++
    }
    return { required, delivered, complete: delivered >= required }
  }
  const p = getDeliverableProgress(paidCollab, postUrl, ugcOnly)
  if (p.total > 0) return { required: p.total, delivered: p.posted, complete: p.complete }
  const has = Boolean((postUrl ?? "").trim()) || (ugcOnly && Boolean((singleDriveLink ?? "").trim()))
  return { required: 1, delivered: has ? 1 : 0, complete: has }
}

export const postsDeliveredLabel = (p: PostsProgress, ugc = false) =>
  `${p.delivered} of ${p.required} ${ugc ? "content" : `post${p.required === 1 ? "" : "s"}`} delivered`

/** Shown wherever a move to Completed is refused. */
export const completionBlockedMessage = (p: PostsProgress, ugc = false) =>
  `${postsDeliveredLabel(p, ugc)}. This creator moves to Completed after the last ${ugc ? "piece of content" : "post"}.`
