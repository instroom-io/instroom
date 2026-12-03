// Influencer List custom columns: the shape the sheet reads, and how a row's
// values are stored. Shared by the custom-fields route, the influencer list
// GET and the influencer PUT.

import { prisma, withUtf8mb4 } from "@/lib/prisma"

export const CUSTOM_FIELD_TYPES = new Set(["text", "number", "dropdown", "multi-select", "date", "boolean", "url"])
export const CUSTOM_FIELD_GROUPS = new Set(["Influencer Details", "Approval Details", "Outreach Details"])
export const DEFAULT_CUSTOM_FIELD_GROUP = "Influencer Details"

/**
 * The schema has no column for the header group, so it is kept in
 * validation_rules, which nothing else uses.
 */
export function serializeCustomField(f: {
  id: string
  field_key: string
  field_name: string
  field_type: string
  field_options: unknown
  description: string | null
  validation_rules: unknown
}) {
  const rules = (f.validation_rules ?? {}) as { assignedGroup?: string }
  return {
    id: f.id,
    field_key: f.field_key,
    field_name: f.field_name,
    field_type: f.field_type,
    field_options: Array.isArray(f.field_options) ? f.field_options : [],
    assignedGroup:
      rules.assignedGroup && CUSTOM_FIELD_GROUPS.has(rules.assignedGroup)
        ? rules.assignedGroup
        : DEFAULT_CUSTOM_FIELD_GROUP,
    description: f.description ?? undefined,
  }
}

/**
 * Makes `values` (field_key → value) the row's complete set of custom values:
 * keys present are written, the brand's other columns are cleared for this row.
 * Blank values are cleared rather than stored. Unknown keys are ignored.
 */
export async function replaceCustomValues(
  brandId: string,
  brandInfluencerId: string,
  values: Record<string, unknown>
) {
  const fields = await prisma.brandCustomField.findMany({
    where: { brand_id: brandId },
    select: { id: true, field_key: true },
  })
  if (fields.length === 0) return

  const keep: { fieldId: string; value: string }[] = []
  for (const f of fields) {
    const raw = values[f.field_key]
    const value = raw === undefined || raw === null ? "" : String(raw)
    if (value.trim()) keep.push({ fieldId: f.id, value })
  }
  const keptIds = new Set(keep.map((k) => k.fieldId))
  const clearIds = fields.map((f) => f.id).filter((id) => !keptIds.has(id))

  type Client = Parameters<Parameters<typeof withUtf8mb4>[0]>[0] | typeof prisma
  const write = async (client: Client) => {
    if (clearIds.length) {
      await client.brandInfluencerCustomValue.deleteMany({
        where: { brand_influencer_id: brandInfluencerId, custom_field_id: { in: clearIds } },
      })
    }
    // Sequential: this deployment's pool is tiny (connection_limit=3).
    for (const k of keep) {
      await client.brandInfluencerCustomValue.upsert({
        where: {
          brand_influencer_id_custom_field_id: {
            brand_influencer_id: brandInfluencerId,
            custom_field_id: k.fieldId,
          },
        },
        create: { brand_influencer_id: brandInfluencerId, custom_field_id: k.fieldId, value: k.value },
        update: { value: k.value },
      })
    }
  }

  // Free text can carry emoji; see withUtf8mb4 in lib/prisma.ts.
  if (/[\u{10000}-\u{10FFFF}]/u.test(JSON.stringify(keep))) {
    await withUtf8mb4((tx) => write(tx))
  } else {
    await write(prisma)
  }
}
