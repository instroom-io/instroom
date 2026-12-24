import { prisma } from "./prisma"
import { type BrandCapability, parseAccessOverrides, roleHasCapability } from "./role-capabilities"

export type { BrandCapability }

export async function hasBrandCapability(
  brandId: string,
  userId: string,
  capability: BrandCapability
): Promise<boolean> {
  const brand = await prisma.brand.findUnique({
    where: { id: brandId },
    select: { owner_id: true },
  })
  if (!brand) return false
  if (brand.owner_id === userId) return true

  const member = await prisma.brandMember.findFirst({
    where: { brand_id: brandId, user_id: userId },
    select: { role: true, permissions: true },
  })
  if (!member) return false

  return roleHasCapability(member.role, capability, parseAccessOverrides(member.permissions))
}

/**
 * Post Tracker stages (5+) need the right to approve: its automatic jobs
 * (detected posts, no-post) write approval_status "Approved" on those rows.
 */
export async function canMoveToStage(
  brandId: string,
  userId: string,
  stage: unknown,
  currentStage?: number | null
): Promise<boolean> {
  const next = parseInt(String(stage))
  if (!(next >= 5) || next === currentStage) return true
  return hasBrandCapability(brandId, userId, "approveInfluencers")
}
