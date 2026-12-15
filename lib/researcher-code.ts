// Researcher codes and the Sourced By auto-fill.

import { prisma } from "@/lib/prisma"

const CODE_PATTERN = /^[A-Za-z0-9 _-]{1,30}$/

export const SOURCED_BY_KEY = "sourced_by"
export const SOURCED_DATE_KEY = "sourced_date"

/** undefined = not sent, null = cleared; throws if invalid. */
export function parseResearcherCode(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null) return null
  if (typeof raw !== "string") throw new Error("Researcher code must be text.")
  const code = raw.trim().replace(/\s+/g, " ")
  if (!code) return null
  if (!CODE_PATTERN.test(code)) {
    throw new Error("Researcher code can use letters, numbers, spaces, - and _ (max 30).")
  }
  return code
}

export async function researcherCodeTaken(
  brandId: string,
  code: string,
  exclude: { userId?: string; email?: string } = {}
) {
  const [member, invite] = await Promise.all([
    prisma.brandMember.findFirst({
      where: { brand_id: brandId, researcher_code: code, ...(exclude.userId ? { user_id: { not: exclude.userId } } : {}) },
      select: { id: true },
    }),
    prisma.brandInvitation.findFirst({
      where: { brand_id: brandId, researcher_code: code, status: "pending", ...(exclude.email ? { email: { not: exclude.email } } : {}) },
      select: { id: true },
    }),
  ])
  return Boolean(member || invite)
}

export const RESEARCHER_CODE_TAKEN = "Another team member in this workspace already uses this code."

export async function addedByUserId(brandId: string, brandInfluencerId: string) {
  const log = await prisma.activityLog.findFirst({
    where: { brand_id: brandId, action: "influencer.added", entity_type: "brand_influencer", entity_id: brandInfluencerId },
    orderBy: { created_at: "asc" },
    select: { user_id: true },
  })
  return log?.user_id ?? null
}

function sourcedDateValue(fieldType: string, date: Date) {
  const iso = date.toISOString().slice(0, 10)
  if (fieldType === "date") return iso
  const [y, m, d] = iso.split("-")
  return `${d}/${m}/${y}`
}

async function sourcedField(brandId: string, key: string, name: string, type: string, createdBy: string) {
  const existing = await prisma.brandCustomField.findUnique({
    where: { brand_id_field_key: { brand_id: brandId, field_key: key } },
    select: { id: true, field_type: true },
  })
  if (existing) return existing
  try {
    const sortOrder = await prisma.brandCustomField.count({ where: { brand_id: brandId } })
    return await prisma.brandCustomField.create({
      data: {
        brand_id: brandId,
        field_key: key,
        field_name: name,
        field_type: type,
        field_options: [],
        validation_rules: { assignedGroup: "Approval Details" },
        sort_order: sortOrder,
        created_by: createdBy,
      },
      select: { id: true, field_type: true },
    })
  } catch {
    // Created by a concurrent add.
    return prisma.brandCustomField.findUnique({
      where: { brand_id_field_key: { brand_id: brandId, field_key: key } },
      select: { id: true, field_type: true },
    })
  }
}

/** Fills blank Sourced By / Sourced Date for a researcher's add. Never throws. */
export async function fillSourcedBy(
  brandId: string,
  brandInfluencerId: string,
  adderId: string | null
): Promise<Record<string, string>> {
  if (!adderId) return {}
  try {
    const member = await prisma.brandMember.findUnique({
      where: { brand_id_user_id: { brand_id: brandId, user_id: adderId } },
      select: { role: true, researcher_code: true },
    })
    if (member?.role !== "researcher" || !member.researcher_code) return {}

    const byField = await sourcedField(brandId, SOURCED_BY_KEY, "Sourced By", "text", adderId)
    const dateField = await sourcedField(brandId, SOURCED_DATE_KEY, "Sourced Date", "date", adderId)
    const fields = [
      byField && { id: byField.id, key: SOURCED_BY_KEY, value: member.researcher_code },
      dateField && { id: dateField.id, key: SOURCED_DATE_KEY, value: sourcedDateValue(dateField.field_type, new Date()) },
    ].filter(Boolean) as { id: string; key: string; value: string }[]

    const current = await prisma.brandInfluencerCustomValue.findMany({
      where: { brand_influencer_id: brandInfluencerId, custom_field_id: { in: fields.map((f) => f.id) } },
      select: { custom_field_id: true, value: true },
    })
    const filled = new Set(current.filter((v) => v.value?.trim()).map((v) => v.custom_field_id))

    const written: Record<string, string> = {}
    for (const f of fields) {
      if (filled.has(f.id)) continue
      await prisma.brandInfluencerCustomValue.upsert({
        where: { brand_influencer_id_custom_field_id: { brand_influencer_id: brandInfluencerId, custom_field_id: f.id } },
        create: { brand_influencer_id: brandInfluencerId, custom_field_id: f.id, value: f.value },
        update: { value: f.value },
      })
      written[f.key] = f.value
    }
    return written
  } catch (error) {
    console.error("[researcher-code] Sourced By fill failed", error instanceof Error ? error.message : error)
    return {}
  }
}
