// Queries and parsing shared by the app/api/tasktracker/* routes.

import type { NextRequest } from "next/server"
import { INFLUENCER_ACTIONS } from "@/lib/influencer-activity"
import { prisma } from "@/lib/prisma"

export const ADDED_LOG = { action: "influencer.added", entity_type: "brand_influencer" }

const MAX_IDS = 200

/** Brands these accounts own or have been invited to. */
export const visibleTo = (accountIds: string[]) => ({
  OR: [{ owner_id: { in: accountIds } }, { members: { some: { user_id: { in: accountIds } } } }],
})

export function findVisibleBrand(brandId: string, accountIds: string[]) {
  return prisma.brand.findFirst({ where: { id: brandId, ...visibleTo(accountIds) }, select: { id: true } })
}

/** BrandInfluencer id → its earliest "added" log, which decides who gets the credit. */
export async function earliestAddedLogs(brandId: string, brandInfluencerIds: string[]) {
  const logs = await prisma.activityLog.findMany({
    where: { ...ADDED_LOG, brand_id: brandId, entity_id: { in: brandInfluencerIds } },
    orderBy: [{ created_at: "asc" }, { id: "asc" }],
    select: { id: true, entity_id: true, user_id: true, created_at: true },
  })
  const earliest = new Map<string, (typeof logs)[number]>()
  for (const log of logs) if (!earliest.has(log.entity_id)) earliest.set(log.entity_id, log)
  return earliest
}

/** BrandInfluencer id → its latest approval log: the status it set, and when. */
export async function latestApprovalLogs(brandId: string, brandInfluencerIds: string[]) {
  const logs = await prisma.activityLog.findMany({
    where: {
      brand_id: brandId,
      action: INFLUENCER_ACTIONS.approval,
      entity_type: "brand_influencer",
      entity_id: { in: brandInfluencerIds },
    },
    orderBy: [{ created_at: "desc" }, { id: "desc" }],
    // shortcut: 25 changes per creator for a full batch; past that the oldest are missed and read as "no log".
    take: MAX_IDS * 25,
    select: { entity_id: true, details: true, created_at: true },
  })
  const latest = new Map<string, { to: unknown; at: Date }>()
  for (const log of logs) {
    if (!latest.has(log.entity_id)) latest.set(log.entity_id, { to: loggedStatus(log.details), at: log.created_at })
  }
  return latest
}

function loggedStatus(details: string | null): unknown {
  try {
    return JSON.parse(details ?? "null")?.to
  } catch {
    return undefined
  }
}

export function approvalStatus(value: string | null): "Pending" | "Approved" | "Declined" {
  return value === "Approved" || value === "Declined" ? value : "Pending"
}

/** The JSON body with a valid brand_id and 1-200 ids (deduped), or null. */
export async function parseCreatorIdsBody(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const brandId: unknown = body?.brand_id
  const ids: unknown = body?.ids
  if (typeof brandId !== "string" || !brandId.trim()) return null
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_IDS) return null
  if (!ids.every((id): id is string => typeof id === "string")) return null
  return { brandId, ids: [...new Set(ids)], taskCode: body.task_code as unknown }
}
