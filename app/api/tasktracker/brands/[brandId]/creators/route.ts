import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { brandNotFound, invalidRequest, tasktrackerError, tasktrackerRoute } from "@/lib/tasktracker-auth"
import { ADDED_LOG, approvalStatus, earliestAddedLogs, findVisibleBrand } from "@/lib/tasktracker-creators"

const MAX_CREATORS = 500
const LOG_PAGE = 1000

// A time needs its offset: without one it would be read in the server's timezone.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/

/** The creators one researcher added to a brand, newest first. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ brandId: string }> }) {
  return tasktrackerRoute(req, "GET /tasktracker/brands/[brandId]/creators", async (accountIds) => {
    const { brandId } = await params
    const query = req.nextUrl.searchParams
    const code = query.get("code")?.trim().toLowerCase()
    const platform = query.get("platform")?.trim().toLowerCase()
    const sinceParam = query.get("since")
    const since = sinceParam === null ? undefined : new Date(sinceParam)

    if (!code) return invalidRequest("code is required.")
    if (since && (!ISO_DATE.test(sinceParam!) || Number.isNaN(since.getTime()))) {
      return invalidRequest("since must be an ISO date.")
    }

    const brand = await findVisibleBrand(brandId, accountIds)
    if (!brand) return brandNotFound()

    const members = await prisma.brandMember.findMany({
      where: { brand_id: brand.id, researcher_code: { not: null } },
      select: { user_id: true, researcher_code: true },
    })
    const researcher = members.find((m) => m.researcher_code?.toLowerCase() === code)
    if (!researcher) return tasktrackerError(404, "unknown_code", "No team member in this brand has that code.")

    const creators = []
    let cursor: string | undefined
    // Paged because drafts, removed rows and other people's creators only drop out after the log is read.
    while (creators.length <= MAX_CREATORS) {
      const logs = await prisma.activityLog.findMany({
        where: { ...ADDED_LOG, brand_id: brand.id, user_id: researcher.user_id, created_at: { gte: since } },
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        take: LOG_PAGE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, entity_id: true, created_at: true },
      })
      if (logs.length === 0) break

      const earliest = await earliestAddedLogs(brand.id, logs.map((l) => l.entity_id))
      const credited = logs.filter((l) => earliest.get(l.entity_id)?.id === l.id)
      const rows = await prisma.brandInfluencer.findMany({
        where: {
          id: { in: credited.map((l) => l.entity_id) },
          brand_id: brand.id,
          influencer: { is_draft: false, platform: platform || undefined },
        },
        select: {
          id: true,
          approval_status: true,
          influencer: { select: { handle: true, platform: true, full_name: true, social_link: true, email: true } },
        },
      })
      const rowById = new Map(rows.map((r) => [r.id, r]))

      for (const log of credited) {
        const row = rowById.get(log.entity_id)
        if (!row) continue
        const { influencer } = row
        creators.push({
          id: row.id,
          handle: influencer.handle,
          platform: influencer.platform,
          full_name: influencer.full_name,
          profile_url: influencer.social_link || null,
          has_email: Boolean(influencer.email?.trim()),
          approval_status: approvalStatus(row.approval_status),
          added_at: log.created_at.toISOString(),
        })
      }

      if (logs.length < LOG_PAGE) break
      cursor = logs[logs.length - 1].id
    }

    return NextResponse.json({
      creators: creators.slice(0, MAX_CREATORS),
      truncated: creators.length > MAX_CREATORS,
    })
  })
}
