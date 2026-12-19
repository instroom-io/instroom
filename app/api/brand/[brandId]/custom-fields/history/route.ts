import { prisma } from "@/lib/prisma"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { NextRequest, NextResponse } from "next/server"
import { COLUMN_ACTIONS, type ColumnHistoryEntry, type ColumnSnapshot } from "@/lib/column-history"

// GET: the Influencers List column history: who added, changed or removed a
// custom column, newest first. Anyone on the brand can read it.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ brandId: string }> }) {
  const { brandId } = await params
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { owner_id: true } })
  if (!brand) return NextResponse.json({ error: "Workspace not found" }, { status: 404 })
  if (brand.owner_id !== session.user.id) {
    const member = await prisma.brandMember.findFirst({
      where: { brand_id: brandId, user_id: session.user.id },
      select: { id: true },
    })
    if (!member) return NextResponse.json({ error: "Access denied" }, { status: 403 })
  }

  try {
    const logs = await prisma.activityLog.findMany({
      where: {
        brand_id: brandId,
        entity_type: "custom_field",
        action: { in: Object.values(COLUMN_ACTIONS) },
      },
      orderBy: { created_at: "desc" },
      take: 200,
      select: {
        id: true, action: true, details: true, created_at: true,
        user: { select: { name: true, email: true } },
      },
    })

    const entries: ColumnHistoryEntry[] = logs.map((l) => {
      let d: { column?: ColumnSnapshot; before?: ColumnSnapshot; valuesRemoved?: number } = {}
      try { d = JSON.parse(l.details ?? "{}") } catch { /* keep empty */ }
      return {
        id: l.id,
        action: l.action as ColumnHistoryEntry["action"],
        at: l.created_at.toISOString(),
        by: l.user?.name || l.user?.email || "Unknown user",
        column: d.column ?? null,
        before: d.before ?? null,
        valuesRemoved: typeof d.valuesRemoved === "number" ? d.valuesRemoved : null,
      }
    })
    return NextResponse.json({ entries })
  } catch (err) {
    console.error("GET /custom-fields/history:", err instanceof Error ? err.message : err)
    return NextResponse.json({ error: "Couldn't load the column history." }, { status: 500 })
  }
}
