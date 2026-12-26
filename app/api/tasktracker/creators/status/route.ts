import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { publicHandle } from "@/lib/influencer-draft"
import { brandNotFound, invalidRequest, tasktrackerRoute } from "@/lib/tasktracker-auth"
import {
  approvalStatus,
  earliestAddedLogs,
  findVisibleBrand,
  latestApprovalLogs,
  parseCreatorIdsBody,
} from "@/lib/tasktracker-creators"

export async function POST(req: NextRequest) {
  return tasktrackerRoute(req, "POST /tasktracker/creators/status", async (accountIds) => {
    const body = await parseCreatorIdsBody(req)
    if (!body) return invalidRequest("Send brand_id and 1-200 ids.")

    const brand = await findVisibleBrand(body.brandId, accountIds)
    if (!brand) return brandNotFound()

    const rows = await prisma.brandInfluencer.findMany({
      where: { id: { in: body.ids }, brand_id: brand.id },
      select: { id: true, influencer_id: true, approval_status: true, approval_notes: true, decline_notes: true },
    })
    // Not read through the relation: no foreign keys here, and one row whose
    // Influencer is gone would make Prisma fail the whole query.
    const influencers = await prisma.influencer.findMany({
      where: { id: { in: rows.map((r) => r.influencer_id) } },
      select: { id: true, handle: true, platform: true, is_draft: true },
    })
    const earliest = await earliestAddedLogs(brand.id, rows.map((r) => r.id))
    const approvals = await latestApprovalLogs(brand.id, rows.map((r) => r.id))
    const members = await prisma.brandMember.findMany({
      where: { brand_id: brand.id, researcher_code: { not: null } },
      select: { user_id: true, researcher_code: true },
    })
    const influencerById = new Map(influencers.map((i) => [i.id, i]))
    const codeByUser = new Map(members.map((m) => [m.user_id, m.researcher_code]))

    const creators = rows.flatMap((row) => {
      const influencer = influencerById.get(row.influencer_id)
      if (!influencer) return []
      const status = approvalStatus(row.approval_status)
      const added = earliest.get(row.id)
      const approval = approvals.get(row.id)
      return {
        id: row.id,
        handle: publicHandle(influencer.handle),
        platform: influencer.platform,
        approval_status: status,
        decline_reason: status === "Declined" ? row.approval_notes : null,
        decline_notes: status === "Declined" ? row.decline_notes : null,
        marked_at: status !== "Pending" && approval?.to === status ? approval.at.toISOString() : null,
        added_by_code: (added && codeByUser.get(added.user_id)) ?? null,
        added_at: added?.created_at.toISOString() ?? null,
        is_draft: influencer.is_draft,
      }
    })
    const found = new Set(creators.map((c) => c.id))
    return NextResponse.json({ creators, missing: body.ids.filter((id) => !found.has(id)) })
  })
}
