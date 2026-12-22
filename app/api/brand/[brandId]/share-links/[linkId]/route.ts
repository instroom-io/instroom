import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { brandRole } from "@/lib/report-share"
import { canManageShareLinks } from "@/lib/role-capabilities"

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ brandId: string; linkId: string }> }) {
  const { brandId, linkId } = await params
  const auth = await brandRole(brandId)
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (!canManageShareLinks(auth.role)) {
    return NextResponse.json({ error: "Only the owner or a manager can share reports." }, { status: 403 })
  }

  const { count } = await prisma.reportShareLink.updateMany({
    where: { id: linkId, brand_id: brandId, revoked_at: null },
    data: { revoked_at: new Date() },
  })
  if (count === 0) return NextResponse.json({ error: "Link not found" }, { status: 404 })
  return NextResponse.json({ success: true })
}
