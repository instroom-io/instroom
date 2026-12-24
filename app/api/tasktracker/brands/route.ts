import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { tasktrackerRoute } from "@/lib/tasktracker-auth"

export async function GET(req: NextRequest) {
  return tasktrackerRoute(req, "GET /tasktracker/brands", async (ownerIds) => {
    const brands = await prisma.brand.findMany({
      where: { owner_id: { in: ownerIds } },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        is_active: true,
        members: { where: { researcher_code: { not: null } }, select: { researcher_code: true } },
      },
    })
    return NextResponse.json({
      brands: brands.map(({ members, ...brand }) => ({
        ...brand,
        researcher_codes: members.map((m) => m.researcher_code).sort(),
      })),
    })
  })
}
