import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { DEFAULT_CUSTOM_FIELD_GROUP } from "@/lib/custom-fields"
import { brandNotFound, invalidRequest, tasktrackerRoute } from "@/lib/tasktracker-auth"
import { findVisibleBrand, parseCreatorIdsBody } from "@/lib/tasktracker-creators"

const FIELD_KEY = "tasktracker_task"
const TASK_CODE = /^TT-\d{1,8}$/

function findTaskField(brandId: string) {
  return prisma.brandCustomField.findUnique({
    where: { brand_id_field_key: { brand_id: brandId, field_key: FIELD_KEY } },
    select: { id: true },
  })
}

async function findOrCreateTaskField(brandId: string) {
  const existing = await findTaskField(brandId)
  if (existing) return existing
  const sortOrder = await prisma.brandCustomField.count({ where: { brand_id: brandId } })
  try {
    return await prisma.brandCustomField.create({
      data: {
        brand_id: brandId,
        field_key: FIELD_KEY,
        field_name: "Task",
        field_type: "text",
        field_options: [],
        validation_rules: { assignedGroup: DEFAULT_CUSTOM_FIELD_GROUP },
        sort_order: sortOrder,
      },
      select: { id: true },
    })
  } catch (err) {
    // Another request created it first.
    const winner = (err as { code?: string }).code === "P2002" ? await findTaskField(brandId) : null
    if (!winner) throw err
    return winner
  }
}

/** Shows a TaskTracker task code on the brand's Influencer List. Display only. */
export async function POST(req: NextRequest) {
  return tasktrackerRoute(req, "POST /tasktracker/creators/task-code", async (accountIds) => {
    const body = await parseCreatorIdsBody(req)
    if (!body) return invalidRequest("Send brand_id and 1-200 ids.")
    const { taskCode } = body
    if (taskCode !== null && (typeof taskCode !== "string" || !TASK_CODE.test(taskCode))) {
      return invalidRequest("task_code must look like TT-2757, or be null.")
    }

    const brand = await findVisibleBrand(body.brandId, accountIds)
    if (!brand) return brandNotFound()

    const rows = await prisma.brandInfluencer.findMany({
      where: { id: { in: body.ids }, brand_id: brand.id },
      select: { id: true },
    })
    const ids = rows.map((r) => r.id)

    if (ids.length && taskCode === null) {
      const field = await findTaskField(brand.id)
      if (field) {
        await prisma.brandInfluencerCustomValue.deleteMany({
          where: { custom_field_id: field.id, brand_influencer_id: { in: ids } },
        })
      }
    } else if (ids.length) {
      const field = await findOrCreateTaskField(brand.id)
      // Two statements for the whole batch; an upsert per id would be 200 round trips.
      await prisma.brandInfluencerCustomValue.createMany({
        data: ids.map((id) => ({ brand_influencer_id: id, custom_field_id: field.id, value: taskCode })),
        skipDuplicates: true,
      })
      await prisma.brandInfluencerCustomValue.updateMany({
        where: { custom_field_id: field.id, brand_influencer_id: { in: ids } },
        data: { value: taskCode },
      })
    }

    const found = new Set(ids)
    return NextResponse.json({ updated: ids.length, missing: body.ids.filter((id) => !found.has(id)) })
  })
}
