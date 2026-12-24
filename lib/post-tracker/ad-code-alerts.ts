import "server-only"

// Daily: alert the brand team 7 days before an ad code expires (INS-046).
// Once per code and expiry: each code's alertedFor holds the expiry date
// already alerted, and changing "Valid for" or the date received clears it
// (lib/ads-setup parseAdCodes).

import { prisma } from "@/lib/prisma"
import { adCodeState, formatDay, readAdCodes } from "@/lib/ads-setup"
import { notifyAdCodeExpiring } from "./notify"

export type AdCodeAlertSummary = { checked: number; alerted: number; changedConcurrently: number }

export async function runAdCodeAlerts(now: Date = new Date()): Promise<AdCodeAlertSummary> {
  const rows = await prisma.brandInfluencer.findMany({
    where: { product_details: { contains: "adCodes" } },
    select: { id: true, brand_id: true, product_details: true },
  })
  const summary: AdCodeAlertSummary = { checked: rows.length, alerted: 0, changedConcurrently: 0 }
  for (const row of rows) {
    let d: Record<string, unknown>
    try { d = JSON.parse(row.product_details ?? "{}") } catch { continue }
    const codes = readAdCodes(d)
    const due: { code: string; platform: string; expires: Date; daysLeft: number }[] = []
    const next = codes.map((c) => {
      const st = adCodeState(c, now)
      if (st.kind !== "ending") return c
      const key = st.expires.toISOString().slice(0, 10)
      if (c.alertedFor === key) return c
      due.push({ code: c.code, platform: c.platform, expires: st.expires, daysLeft: st.daysLeft })
      return { ...c, alertedFor: key }
    })
    if (!due.length) continue
    // Mark first (only if nobody changed the row since it was read), so a
    // retry never sends the same alert twice.
    const res = await prisma.brandInfluencer.updateMany({
      where: { id: row.id, product_details: row.product_details },
      data: { product_details: JSON.stringify({ ...d, adCodes: next }) },
    })
    if (res.count === 0) { summary.changedConcurrently++; continue }
    for (const c of due) {
      await notifyAdCodeExpiring(row.brand_id, row.id, {
        platform: c.platform, expiresLabel: formatDay(c.expires), daysLeft: c.daysLeft,
      })
      summary.alerted++
    }
  }
  return summary
}
