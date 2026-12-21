import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { brandRole, cleanShareFilters, newShareToken } from "@/lib/report-share"
import { canManageShareLinks } from "@/lib/role-capabilities"

const DENIED = () => NextResponse.json({ error: "Only the owner or a manager can share reports." }, { status: 403 })

export async function GET(_req: NextRequest, { params }: { params: Promise<{ brandId: string }> }) {
  const { brandId } = await params
  const auth = await brandRole(brandId)
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (!canManageShareLinks(auth.role)) return DENIED()

  const links = await prisma.reportShareLink.findMany({
    where: { brand_id: brandId, revoked_at: null },
    orderBy: { created_at: "desc" },
    select: { id: true, token: true, filters: true, created_at: true },
  })
  return NextResponse.json({ links })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ brandId: string }> }) {
  const { brandId } = await params
  const auth = await brandRole(brandId)
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (!canManageShareLinks(auth.role)) return DENIED()

  const body = await req.json().catch(() => ({}))
  const link = await prisma.reportShareLink.create({
    data: { token: newShareToken(), brand_id: brandId, created_by: auth.userId, filters: cleanShareFilters(body.filters) },
    select: { id: true, token: true, filters: true, created_at: true },
  })
  return NextResponse.json({ link })
}
