import { prisma } from "@/lib/prisma"

const CODE_PATTERN = /^[A-Za-z0-9 _-]{1,30}$/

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
