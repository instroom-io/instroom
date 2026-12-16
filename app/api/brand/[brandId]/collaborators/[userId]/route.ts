import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { NextResponse } from "next/server"
import { parseResearcherCode, researcherCodeTaken, RESEARCHER_CODE_TAKEN } from "@/lib/researcher-code"
import { parseAccessOverrides } from "@/lib/role-capabilities"
import { Prisma } from "@prisma/client"

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ brandId: string; userId: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { brandId, userId } = await params
    const body = await req.json()
    const { role } = body

    if (role !== undefined && !["manager", "researcher", "viewer"].includes(role)) {
      return NextResponse.json(
        { error: "Invalid role" },
        { status: 400 }
      )
    }

    let code: string | null | undefined
    try {
      code = parseResearcherCode(body.researcherCode)
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 400 })
    }
    // null = back to role defaults
    const permissions =
      body.permissions === undefined ? undefined : body.permissions === null ? null : parseAccessOverrides(body.permissions)
    if (role === undefined && code === undefined && permissions === undefined) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 })
    }

    // Verify user owns the brand
    const brand = await prisma.brand.findUnique({
      where: { id: brandId },
    })

    if (!brand || brand.owner_id !== session.user.id) {
      return NextResponse.json(
        { error: "Workspace not found or unauthorized" },
        { status: 403 }
      )
    }

    const existing = await prisma.brandMember.findUnique({
      where: { brand_id_user_id: { brand_id: brandId, user_id: userId } },
      select: { role: true },
    })
    if (!existing) {
      return NextResponse.json({ error: "Member not found" }, { status: 404 })
    }

    // Only researchers carry a code.
    const nextRole = role ?? existing.role
    const data: { role?: string; researcher_code?: string | null; permissions?: Prisma.InputJsonValue | typeof Prisma.DbNull } = {}
    if (role !== undefined) data.role = role
    if (permissions !== undefined) {
      data.permissions = permissions && Object.keys(permissions).length ? permissions : Prisma.DbNull
    }
    if (nextRole !== "researcher") data.researcher_code = null
    else if (code !== undefined) data.researcher_code = code

    if (data.researcher_code && (await researcherCodeTaken(brandId, data.researcher_code, { userId }))) {
      return NextResponse.json({ error: RESEARCHER_CODE_TAKEN }, { status: 409 })
    }

    const member = await prisma.brandMember.update({
      where: { brand_id_user_id: { brand_id: brandId, user_id: userId } },
      data,
      include: {
        user: {
          select: { id: true, email: true, name: true },
        },
      },
    })

    return NextResponse.json({
      success: true,
      member: {
        id: member.user.id,
        email: member.user.email,
        name: member.user.name,
        role: member.role,
        researcherCode: member.researcher_code,
        permissions: parseAccessOverrides(member.permissions),
      },
    })
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to update collaborator" },
      { status: 500 }
    )
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ brandId: string; userId: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { brandId, userId } = await params

    // Verify user owns the brand
    const brand = await prisma.brand.findUnique({
      where: { id: brandId },
    })

    if (!brand || brand.owner_id !== session.user.id) {
      return NextResponse.json(
        { error: "Workspace not found or unauthorized" },
        { status: 403 }
      )
    }

    // Can't remove self as owner - need to transfer ownership first
    if (userId === session.user.id) {
      return NextResponse.json(
        {
          error:
            "You cannot remove yourself. Transfer ownership to another user first.",
        },
        { status: 400 }
      )
    }

    // Remove collaborator
    await prisma.brandMember.delete({
      where: { brand_id_user_id: { brand_id: brandId, user_id: userId } },
    })

    return NextResponse.json({
      success: true,
      message: "Collaborator removed",
    })
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to remove collaborator" },
      { status: 500 }
    )
  }
}
