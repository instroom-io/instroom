import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { fillMissingAverages } from "@/lib/influencer-averages"

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ brandId: string; id: string }> }
) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { brandId, id } = await params
  const bi = await prisma.brandInfluencer.findFirst({
    where: {
      id,
      brand_id: brandId,
      brand: { is_active: true, OR: [{ owner_id: session.user.id }, { members: { some: { user_id: session.user.id } } }] },
    },
    select: { influencer_id: true },
  })
  if (!bi) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const averages = await fillMissingAverages(bi.influencer_id)
  return NextResponse.json({ averages })
}
