import { prisma, withUtf8mb4 } from "@/lib/prisma"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { isDatabaseCapacityError, databaseCapacityResponse } from "@/lib/db-capacity"
import {
  CUSTOM_FIELD_TYPES,
  CUSTOM_FIELD_GROUPS,
  DEFAULT_CUSTOM_FIELD_GROUP,
  serializeCustomField,
} from "@/lib/custom-fields"
import { NextRequest, NextResponse } from "next/server"
import { canManageColumns } from "@/lib/role-capabilities"
import { logActivity } from "@/lib/activity-log"
import { COLUMN_ACTIONS, columnSnapshot } from "@/lib/column-history"

// The Influencer List's own columns, one set per brand. Values live in
// BrandInfluencerCustomValue and are written through the influencer PUT route.

/** Owner or member, the same gate as the influencer routes. */
async function authorize(brandId: string) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }
  const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { owner_id: true } })
  if (!brand) {
    return { error: NextResponse.json({ error: "Workspace not found" }, { status: 404 }) }
  }
  const member =
    brand.owner_id === session.user.id
      ? { role: "owner" }
      : await prisma.brandMember.findFirst({
          where: { brand_id: brandId, user_id: session.user.id },
          select: { role: true },
        })
  if (!member) {
    return { error: NextResponse.json({ error: "Access denied" }, { status: 403 }) }
  }
  return { userId: session.user.id, role: member.role }
}

const COLUMNS_DENIED = () =>
  NextResponse.json({ error: "Only the owner or a manager can add or delete columns." }, { status: 403 })

function failure(err: unknown, label: string) {
  const message = err instanceof Error ? err.message : String(err)
  console.error(`${label}:`, message)
  if (isDatabaseCapacityError(message)) return databaseCapacityResponse()
  return NextResponse.json({ error: "Couldn't save this column. Please try again." }, { status: 500 })
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ brandId: string }> }) {
  try {
    const { brandId } = await params
    const auth = await authorize(brandId)
    if (auth.error) return auth.error

    const fields = await prisma.brandCustomField.findMany({
      where: { brand_id: brandId },
      orderBy: [{ sort_order: "asc" }, { created_at: "asc" }],
    })
    return NextResponse.json({ customFields: fields.map(serializeCustomField) })
  } catch (err) {
    return failure(err, "GET /custom-fields")
  }
}

/** Creates the column, or updates it when the brand already has that key. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ brandId: string }> }) {
  try {
    const { brandId } = await params
    const auth = await authorize(brandId)
    if (auth.error) return auth.error

    const body = await req.json().catch(() => ({}))
    const fieldName = typeof body.field_name === "string" ? body.field_name.trim() : ""
    const fieldKey = typeof body.field_key === "string" ? body.field_key.trim() : ""
    if (!fieldName || !fieldKey) {
      return NextResponse.json(
        { error: "Column names need at least one letter or number." },
        { status: 400 }
      )
    }
    if (fieldName.length > 100 || fieldKey.length > 100) {
      return NextResponse.json({ error: "Column name is too long." }, { status: 400 })
    }

    const fieldType = CUSTOM_FIELD_TYPES.has(body.field_type) ? body.field_type : "text"
    const fieldOptions: string[] = Array.isArray(body.field_options)
      ? body.field_options
          .filter((o: unknown): o is string => typeof o === "string" && o.trim().length > 0)
          .map((o: string) => o.trim())
      : []
    const assignedGroup = CUSTOM_FIELD_GROUPS.has(body.assignedGroup)
      ? body.assignedGroup
      : DEFAULT_CUSTOM_FIELD_GROUP
    const description =
      typeof body.description === "string" && body.description.trim()
        ? body.description.trim().slice(0, 500)
        : null

    const data = {
      field_name: fieldName,
      field_type: fieldType,
      field_options: fieldOptions,
      description,
      validation_rules: { assignedGroup },
    }

    // Always through withUtf8mb4: names and options may carry emoji, and a
    // column is created rarely enough that the extra round trip doesn't matter.
    const existing = await prisma.brandCustomField.findUnique({
      where: { brand_id_field_key: { brand_id: brandId, field_key: fieldKey } },
    })
    if (!existing && !canManageColumns(auth.role)) return COLUMNS_DENIED()

    const saved = await withUtf8mb4(async (tx) => {
      const sortOrder = await tx.brandCustomField.count({ where: { brand_id: brandId } })
      return tx.brandCustomField.upsert({
        where: { brand_id_field_key: { brand_id: brandId, field_key: fieldKey } },
        create: {
          brand_id: brandId,
          field_key: fieldKey,
          sort_order: sortOrder,
          created_by: auth.userId,
          ...data,
        },
        update: data,
      })
    })

    // Column history: who added a column, or changed one, and when.
    const after = columnSnapshot(saved)
    if (!existing) {
      await logActivity({
        brandId, userId: auth.userId, action: COLUMN_ACTIONS.added,
        entityType: "custom_field", entityId: saved.id, details: { column: after },
      })
    } else {
      const before = columnSnapshot(existing)
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        await logActivity({
          brandId, userId: auth.userId, action: COLUMN_ACTIONS.updated,
          entityType: "custom_field", entityId: saved.id, details: { before, column: after },
        })
      }
    }

    return NextResponse.json({ customField: serializeCustomField(saved) })
  } catch (err) {
    return failure(err, "POST /custom-fields")
  }
}

/** DELETE ?field_key=… removes the column and every value stored in it. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ brandId: string }> }) {
  try {
    const { brandId } = await params
    const auth = await authorize(brandId)
    if (auth.error) return auth.error

    if (!canManageColumns(auth.role)) return COLUMNS_DENIED()

    const fieldKey = new URL(req.url).searchParams.get("field_key") ?? ""
    if (!fieldKey) {
      return NextResponse.json({ error: "field_key is required" }, { status: 400 })
    }

    const field = await prisma.brandCustomField.findUnique({
      where: { brand_id_field_key: { brand_id: brandId, field_key: fieldKey } },
    })
    if (!field) return NextResponse.json({ success: true })

    const [removedValues] = await prisma.$transaction([
      prisma.brandInfluencerCustomValue.deleteMany({ where: { custom_field_id: field.id } }),
      prisma.brandCustomField.delete({ where: { id: field.id } }),
    ])
    await logActivity({
      brandId, userId: auth.userId, action: COLUMN_ACTIONS.removed,
      entityType: "custom_field", entityId: field.id,
      details: { column: columnSnapshot(field), valuesRemoved: removedValues.count },
    })
    return NextResponse.json({ success: true })
  } catch (err) {
    return failure(err, "DELETE /custom-fields")
  }
}
