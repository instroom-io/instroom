import { prisma } from "@/lib/prisma"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { NextRequest, NextResponse } from "next/server"
import {
  ACTIONS_BY_KIND,
  ALL_ACTIVITY_ACTIONS,
  describeActivity,
  isDraftHandle,
  kindOf,
  type ActivityEntry,
  type ActivityKind,
} from "@/lib/influencer-activity"
import { canViewListActivity } from "@/lib/role-capabilities"

const PAGE_SIZE = 50

// GET ?type=all|added|edited|approval|deleted|columns&from=<ISO>&to=<ISO>&before=<ISO date>
// The Influencers List activity, newest first, 50 at a time. Only the
// brand owner and managers can read it.
export async function GET(req: NextRequest, { params }: { params: Promise<{ brandId: string }> }) {
  const { brandId } = await params
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { owner_id: true } })
  if (!brand) return NextResponse.json({ error: "Workspace not found" }, { status: 404 })
  const role =
    brand.owner_id === session.user.id
      ? "owner"
      : (await prisma.brandMember.findFirst({
          where: { brand_id: brandId, user_id: session.user.id },
          select: { role: true },
        }))?.role ?? null
  if (!role) return NextResponse.json({ error: "Access denied" }, { status: 403 })
  if (!canViewListActivity(role)) {
    return NextResponse.json({ error: "Only the owner or a manager can view the activity." }, { status: 403 })
  }

  const url = new URL(req.url)
  const type = url.searchParams.get("type") ?? "all"
  const actions = type in ACTIONS_BY_KIND ? ACTIONS_BY_KIND[type as ActivityKind] : ALL_ACTIVITY_ACTIONS
  const beforeParam = url.searchParams.get("before")
  const before = beforeParam ? new Date(beforeParam) : null
  const asDate = (v: string | null) => {
    const d = v ? new Date(v) : null
    return d && !Number.isNaN(d.getTime()) ? d : null
  }
  const from = asDate(url.searchParams.get("from"))
  const to = asDate(url.searchParams.get("to"))
  // Paging cursor and the "to" end both cap created_at: use the earlier one.
  const validBefore = before && !Number.isNaN(before.getTime()) ? before : null
  const upper = validBefore && to ? (validBefore < to ? { lt: validBefore } : { lte: to }) : validBefore ? { lt: validBefore } : to ? { lte: to } : null

  try {
    const logs = await prisma.activityLog.findMany({
      where: {
        brand_id: brandId,
        action: { in: actions },
        ...(upper || from ? { created_at: { ...(upper ?? {}), ...(from ? { gte: from } : {}) } } : {}),
      },
      orderBy: { created_at: "desc" },
      take: PAGE_SIZE + 1,
      select: {
        id: true, action: true, entity_id: true, details: true, created_at: true,
        user: { select: { name: true, email: true } },
      },
    })
    const page = logs.slice(0, PAGE_SIZE)

    // Name the creator from the live row when it still exists; a deleted one
    // is named from the handle kept in its log.
    const ids = [...new Set(page.filter((l) => l.action.startsWith("influencer.")).map((l) => l.entity_id))]
    const rows = ids.length
      ? await prisma.brandInfluencer.findMany({
          where: { id: { in: ids }, brand_id: brandId },
          select: { id: true, influencer: { select: { handle: true } } },
        })
      : []
    const handleById = new Map(rows.map((r) => [r.id, r.influencer?.handle ?? null]))

    const entries: ActivityEntry[] = page.map((l) => {
      let d: Record<string, unknown> = {}
      try { d = JSON.parse(l.details ?? "{}") ?? {} } catch { /* keep empty */ }
      const isInfluencer = l.action.startsWith("influencer.")
      const handle = isInfluencer
        ? handleById.get(l.entity_id) ?? (typeof d.handle === "string" ? d.handle : null)
        : null
      return {
        id: l.id,
        kind: kindOf(l.action),
        at: l.created_at.toISOString(),
        by: l.user?.name || l.user?.email || "Unknown user",
        subject: handle && !isDraftHandle(handle) ? `@${handle.replace(/^@/, "")}` : null,
        text: describeActivity(l.action, d, handle),
      }
    })

    return NextResponse.json({
      entries,
      nextBefore: logs.length > PAGE_SIZE ? page[page.length - 1].created_at.toISOString() : null,
    })
  } catch (err) {
    console.error("GET /influencers/history:", err instanceof Error ? err.message : err)
    return NextResponse.json({ error: "Couldn't load the activity." }, { status: 500 })
  }
}
