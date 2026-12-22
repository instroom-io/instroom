import { NextRequest, NextResponse } from "next/server"
import { brandRole, showReportFooter } from "@/lib/report-share"

export async function GET(_req: NextRequest, { params }: { params: Promise<{ brandId: string }> }) {
  const { brandId } = await params
  if (!(await brandRole(brandId))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  return NextResponse.json({ show: await showReportFooter(brandId) })
}
