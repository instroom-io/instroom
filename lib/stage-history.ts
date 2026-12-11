// ─── Stage moves in History, with a 10-second settle window ──────────────────
// Every stage move (Pipeline and Post Tracker, by a person or automatic) is
// logged through logStageMove. People sometimes move a card by mistake and fix
// it straight away, so moves of the same card by the same actor within
// STAGE_LOG_WINDOW_MS are merged into ONE entry:
//
//   • moved again in the window   → the entry keeps its original "from" and
//                                    takes the new "to" (only the final stage)
//   • ended up where it started   → the entry is deleted (e.g. an Undo)
//
// The window restarts on each move (the entry's created_at is bumped), and the
// History route hides stage entries younger than the window, so History only
// ever shows a move once it has settled. Same window as the Pipeline's Undo
// message (UNDO_WINDOW_MS in app/dashboard/pipeline/kanban/kanban-board.tsx).

import { prisma } from "@/lib/prisma"
import type { ClosedColumn } from "@/lib/post-tracker-status"

export const STAGE_LOG_WINDOW_MS = 10_000

/** Actions that are stage moves — merged here, and held back by the History route. */
export const STAGE_MOVE_ACTIONS = [
  "pipeline.status_changed",
  "pipeline.stage_changed",
  "posttracker.stage_changed",
  "posttracker.auto_no_post",
  "posttracker.no_post_lost",
] as const

// Pipeline entries store raw contact_status / stage values; two values can be
// the same board column ("not_contacted" and "pending" are both For Outreach).
const BOARD_COLUMN: Record<string, string> = {
  not_contacted: "For Outreach", pending: "For Outreach", contacted: "Contacted",
  responded: "Contacted", replied: "Contacted", no_response: "Contacted", email_error: "Contacted",
  negotiating: "In Conversation", interested: "In Conversation", paid_collab: "In Conversation",
  agreed: "Deal Agreed", for_order_creation: "Post Tracker", not_interested: "Not Interested",
}
const STAGE_NUMBER_COLUMN: Record<number, string> = {
  0: "Not Interested", 1: "For Outreach", 2: "Contacted", 3: "In Conversation", 4: "Deal Agreed",
}

function column(v: unknown): string {
  if (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v))) {
    const n = Number(v)
    return n >= 5 ? "Post Tracker" : STAGE_NUMBER_COLUMN[n] ?? String(n)
  }
  const s = String(v ?? "")
  return BOARD_COLUMN[s] ?? s
}

function sameStage(a: unknown, b: unknown): boolean {
  return column(a) === column(b)
}

/**
 * The Post Tracker column as the board shows it, with Completed split out
 * of Posted. `stored` is product_details.closedStatus.
 */
export function postTrackerStageLabel(
  stored: ClosedColumn | string | null | undefined,
  completed: unknown,
  stage?: number | null
): string {
  const col = stored || (stage === 7 ? "Delivered" : stage === 8 ? "Posted" : "For Order Creation")
  return col === "Posted" && completed === true ? "Completed" : col
}

function parse(raw: string | null | undefined): Record<string, unknown> {
  try {
    const v = JSON.parse(raw ?? "{}")
    return v && typeof v === "object" ? v : {}
  } catch {
    return {}
  }
}

export async function logStageMove(params: {
  brandId: string
  /** Who moved it. Automatic moves are stored under the brand owner. */
  userId: string
  action: (typeof STAGE_MOVE_ACTIONS)[number]
  entityId: string
  from: unknown
  to: unknown
  /** Extra details kept on the entry (decline reason, …). */
  details?: Record<string, unknown>
  /** Set for automatic moves, e.g. "Shopify fulfilment" or "Post detection". */
  automaticSource?: string
}): Promise<void> {
  const { brandId, userId, action, entityId, from, to, details, automaticSource } = params
  try {
    if (sameStage(from, to)) return
    const auto = automaticSource ? { automatic: true, source: automaticSource } : {}
    const now = new Date()

    const recent = await prisma.activityLog.findFirst({
      where: {
        brand_id: brandId,
        entity_type: "brand_influencer",
        entity_id: entityId,
        action,
        user_id: userId,
        created_at: { gte: new Date(now.getTime() - STAGE_LOG_WINDOW_MS) },
      },
      orderBy: { created_at: "desc" },
      select: { id: true, details: true },
    })
    const prev = recent ? parse(recent.details) : null
    // Only merge with the same kind of actor (a person vs. one automatic source).
    const mergeable = prev && (prev.source ?? null) === (automaticSource ?? null)

    if (recent && prev && mergeable) {
      const origin = prev.from
      if (sameStage(origin, to)) {
        await prisma.activityLog.delete({ where: { id: recent.id } })
        return
      }
      await prisma.activityLog.update({
        where: { id: recent.id },
        data: { details: JSON.stringify({ ...details, ...auto, from: origin, to }), created_at: now },
      })
      return
    }

    await prisma.activityLog.create({
      data: {
        brand_id: brandId,
        user_id: userId,
        action,
        entity_type: "brand_influencer",
        entity_id: entityId,
        details: JSON.stringify({ ...details, ...auto, from, to }),
        // Explicit, so the window compares JS time with JS time.
        created_at: now,
      },
    })
  } catch (e) {
    console.error("logStageMove failed:", e)
  }
}

/** Brand owner id — automatic moves are stored under it and shown as automatic. */
export async function brandOwnerId(brandId: string): Promise<string | null> {
  const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { owner_id: true } })
  return brand?.owner_id ?? null
}
