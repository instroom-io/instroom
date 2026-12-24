import "server-only"
import { NO_POST_AFTER_DAYS } from "@/lib/post-tracker/no-post"

// Delivered 10+ days with no post → No post, as a follow-up: only the column
// changes (stage 7 and dates kept), so detection still moves it to Posted.

import { collabOf, collabTypeOf, isUgcContentOnly } from "@/lib/collab-types"
import { prisma, withUtf8mb4 } from "@/lib/prisma"
import { logStageMove } from "@/lib/stage-history"
import { getDeliverables, isNoPostRequired } from "@/lib/deliverables"
import { parseDetails, postTrackerColumn } from "./apply"
import { NO_POST_LOST_ACTION, NO_POST_LOST_DAYS, isNoPostLost, noPostClockStart } from "./no-post"

export const AUTO_NO_POST_DAYS = NO_POST_AFTER_DAYS
const DAY_MS = 24 * 60 * 60 * 1000
const LOG = "[auto-no-post]"

export const AUTO_NO_POST_ACTION = "posttracker.auto_no_post"

/** Later of delivered_at and the last manual move into Delivered. */
export function deliveredClockStart(deliveredAt: Date | null, details: Record<string, unknown>): Date | null {
  const since = typeof details.deliveredSince === "string" ? new Date(details.deliveredSince) : null
  const candidates = [deliveredAt, since && !Number.isNaN(since.getTime()) ? since : null].filter(
    (d): d is Date => d instanceof Date
  )
  if (candidates.length === 0) return null
  return new Date(Math.max(...candidates.map((d) => d.getTime())))
}

function hasPostOnCard(postUrl: string | null, details: Record<string, unknown>): boolean {
  if ((postUrl ?? "").trim()) return true
  // Content received only stands in for a post on UGC without Affiliate.
  const contentOnly = isUgcContentOnly(collabOf(details))
  if (contentOnly && String(details.driveLink ?? "").trim()) return true
  return getDeliverables(details.paidCollab).some(
    (d) => Boolean((d.postUrl ?? "").trim()) || (contentOnly && Boolean((d.driveLink ?? "").trim()))
  )
}

export type AutoNoPostSummary = { checked: number; moved: number; skippedWithPost: number; changedConcurrently: number }

export async function runAutoNoPost(now: Date = new Date()): Promise<AutoNoPostSummary> {
  const cutoff = new Date(now.getTime() - AUTO_NO_POST_DAYS * DAY_MS)
  const summary: AutoNoPostSummary = { checked: 0, moved: 0, skippedWithPost: 0, changedConcurrently: 0 }

  const rows = await prisma.brandInfluencer.findMany({
    where: { stage: 7 },
    select: {
      id: true,
      brand_id: true,
      stage: true,
      shipped_at: true,
      delivered_at: true,
      post_url: true,
      product_details: true,
      updated_at: true,
      brand: { select: { owner_id: true } },
    },
  })

  const due = rows.flatMap((row) => {
    const details = parseDetails(row.product_details)
    if (!details) return []
    if (postTrackerColumn(row.stage, details) !== "Delivered") return []    // INS-048: off for UGC without Affiliate (it delivers content, not
    // posts); on for everything else, Seeding included, so the team sees who
    // didn't post.
    if (isUgcContentOnly(collabOf(details))) return []
    const start = deliveredClockStart(row.delivered_at, details)
    if (!start || start > cutoff) return []
    return [{ row, details, start }]
  })
  summary.checked = due.length
  if (due.length === 0) return summary

  // Detected posts since the ship date count as a post.
  const detected = await prisma.detectedPost.findMany({
    where: { brand_influencer_id: { in: due.map((d) => d.row.id) } },
    select: { brand_influencer_id: true, brand_id: true, published_at: true },
  })

  for (const { row, details, start } of due) {
    const hasDetected = detected.some(
      (p) =>
        p.brand_influencer_id === row.id &&
        p.brand_id === row.brand_id &&
        (!row.shipped_at || (p.published_at != null && p.published_at >= row.shipped_at))
    )
    if (hasDetected || hasPostOnCard(row.post_url, details)) {
      summary.skippedWithPost++
      continue
    }

    const at = now.toISOString()
    const next = { ...details, closedStatus: "No post", completed: false, autoNoPost: { at, deliveredSince: start.toISOString() }, noPostSince: start.toISOString() }
    delete (next as Record<string, unknown>).deliveredSince

    // A manual save since the read wins.
    const result = await withUtf8mb4((tx) =>
      tx.brandInfluencer.updateMany({
        where: { id: row.id, brand_id: row.brand_id, updated_at: row.updated_at },
        data: { product_details: JSON.stringify(next) },
      })
    )
    if (result.count === 0) {
      summary.changedConcurrently++
      continue
    }
    summary.moved++

    if (row.brand?.owner_id) {
      await logStageMove({
        brandId: row.brand_id,
        userId: row.brand.owner_id,
        action: AUTO_NO_POST_ACTION,
        entityId: row.id,
        from: "Delivered",
        to: "No post",
        details: { days: AUTO_NO_POST_DAYS },
        automaticSource: "No post rule",
      })
    }
  }

  console.log(`${LOG} checked ${summary.checked}, moved ${summary.moved}, had a post ${summary.skippedWithPost}, changed mid-run ${summary.changedConcurrently}`)
  return summary
}

// ─── 90-day rule: Late → Lost (INS-015) ──────────────────────────────────────
// A No post card 90+ days after delivery with still no post is marked Lost:
// the column stays No post (a post still moves it to Posted), only the
// noPostLost marker is set, which Analytics counts as a loss.

export type NoPostLostSummary = { checked: number; lost: number; skippedWithPost: number; noClock: number; changedConcurrently: number }

export async function runNoPostLost(now: Date = new Date()): Promise<NoPostLostSummary> {
  const cutoff = new Date(now.getTime() - NO_POST_LOST_DAYS * DAY_MS)
  const summary: NoPostLostSummary = { checked: 0, lost: 0, skippedWithPost: 0, noClock: 0, changedConcurrently: 0 }

  const rows = await prisma.brandInfluencer.findMany({
    // product_details is written with JSON.stringify: no space after the colon.
    where: { product_details: { contains: '"closedStatus":"No post"' } },
    select: {
      id: true,
      brand_id: true,
      shipped_at: true,
      delivered_at: true,
      post_url: true,
      product_details: true,
      updated_at: true,
      brand: { select: { owner_id: true } },
    },
  })

  const due = rows.flatMap((row) => {
    const details = parseDetails(row.product_details)
    if (!details || details.closedStatus !== "No post" || isNoPostLost(details)) return []
    // No post is owed, so it can't be a loss.
    if (isNoPostRequired(collabTypeOf(details))) return []
    const start = noPostClockStart(details, row.delivered_at)
    if (!start) {
      summary.noClock++
      return []
    }
    if (start > cutoff) return []
    return [{ row, details }]
  })
  summary.checked = due.length
  if (due.length === 0) return summary

  const detected = await prisma.detectedPost.findMany({
    where: { brand_influencer_id: { in: due.map((d) => d.row.id) } },
    select: { brand_influencer_id: true, brand_id: true, published_at: true },
  })

  for (const { row, details } of due) {
    const hasDetected = detected.some(
      (p) =>
        p.brand_influencer_id === row.id &&
        p.brand_id === row.brand_id &&
        (!row.shipped_at || (p.published_at != null && p.published_at >= row.shipped_at))
    )
    if (hasDetected || hasPostOnCard(row.post_url, details)) {
      summary.skippedWithPost++
      continue
    }

    const next = { ...details, noPostLost: { at: now.toISOString(), days: NO_POST_LOST_DAYS } }
    const result = await withUtf8mb4((tx) =>
      tx.brandInfluencer.updateMany({
        where: { id: row.id, brand_id: row.brand_id, updated_at: row.updated_at },
        data: { product_details: JSON.stringify(next) },
      })
    )
    if (result.count === 0) {
      summary.changedConcurrently++
      continue
    }
    summary.lost++

    if (row.brand?.owner_id) {
      await logStageMove({
        brandId: row.brand_id,
        userId: row.brand.owner_id,
        action: NO_POST_LOST_ACTION,
        entityId: row.id,
        from: "Late",
        to: "Lost",
        details: { days: NO_POST_LOST_DAYS },
        automaticSource: "90-day rule",
      })
    }
  }

  console.log(`${LOG} 90-day rule: checked ${summary.checked}, lost ${summary.lost}, had a post ${summary.skippedWithPost}, no delivery date ${summary.noClock}, changed mid-run ${summary.changedConcurrently}`)
  return summary
}
