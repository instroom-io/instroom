import { prisma } from "@/lib/prisma"

export async function logActivity({
  brandId,
  userId,
  action,
  entityType,
  entityId,
  details,
}: {
  brandId: string
  userId: string
  action: string
  entityType: string
  entityId: string
  details?: Record<string, unknown>
}) {
  try {
    await prisma.activityLog.create({
      data: {
        brand_id: brandId,
        user_id: userId,
        action,
        entity_type: entityType,
        entity_id: entityId,
        details: JSON.stringify(details ?? {}),
      },
    })
  } catch (e) {
    console.error("logActivity failed:", e)
  }
}

/**
 * One "influencer.approval_changed" entry per creator whose approval really
 * changed, in a single write. Like logActivity, a failure never breaks the action.
 */
export async function logApprovalChanges({
  brandId,
  userId,
  changes,
  to,
  notes = null,
}: {
  brandId: string
  userId: string
  /** BrandInfluencer id and the approval_status it had before the write. */
  changes: { id: string; from: string | null }[]
  to: string | null
  notes?: string | null
}) {
  const changed = changes.filter((c) => c.from !== to)
  if (changed.length === 0) return
  const now = Date.now()
  try {
    await prisma.activityLog.createMany({
      data: changed.map((c, i) => ({
        brand_id: brandId,
        user_id: userId,
        action: "influencer.approval_changed",
        entity_type: "brand_influencer",
        entity_id: c.id,
        details: JSON.stringify({ from: c.from, to, notes }),
        // 1ms apart: the list's activity pages by created_at and would skip entries that share one.
        created_at: new Date(now + i),
      })),
    })
  } catch (e) {
    console.error("logApprovalChanges failed:", e)
  }
}
