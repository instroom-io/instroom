import "server-only"

// Daily: alert the brand team 7 days before a creator's usage rights end
// (INS-040). Once per end date — product_details.usageRightsAlertFor holds the
// end date already alerted, and changing the period clears it.

import { prisma } from "@/lib/prisma"
import { getDeliverables } from "@/lib/deliverables"
import { usageRightsStart, usageRightsTimeline } from "@/lib/collab-types"
import { notifyUsageRightsEnding } from "./notify"

export type UsageRightsAlertSummary = { checked: number; alerted: number; changedConcurrently: number }

export async function runUsageRightsAlerts(now: Date = new Date()): Promise<UsageRightsAlertSummary> {
  const rows = await prisma.brandInfluencer.findMany({
    where: { product_details: { contains: "usageRightsPeriod" } },
    select: { id: true, brand_id: true, product_details: true, posted_at: true },
  })
  const summary: UsageRightsAlertSummary = { checked: rows.length, alerted: 0, changedConcurrently: 0 }
  for (const row of rows) {
    let d: Record<string, unknown>
    try { d = JSON.parse(row.product_details ?? "{}") } catch { continue }
    const start = usageRightsStart({
      postedAt: row.posted_at,
      deliverables: getDeliverables(d.paidCollab),
      contentReceivedAt: d.contentReceivedAt,
    })
    const t = usageRightsTimeline(d.usageRights, d.usageRightsPeriod, start, now)
    if (!t || t.kind !== "ending") continue
    const endKey = t.end.toISOString().slice(0, 10)
    if (d.usageRightsAlertFor === endKey) continue
    // Mark first (only if nobody changed the row since it was read), so a
    // retry never sends the same alert twice.
    const res = await prisma.brandInfluencer.updateMany({
      where: { id: row.id, product_details: row.product_details },
      data: { product_details: JSON.stringify({ ...d, usageRightsAlertFor: endKey }) },
    })
    if (res.count === 0) { summary.changedConcurrently++; continue }
    await notifyUsageRightsEnding(row.brand_id, row.id, {
      endLabel: t.end.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }),
      daysLeft: t.daysLeft,
    })
    summary.alerted++
  }
  return summary
}
