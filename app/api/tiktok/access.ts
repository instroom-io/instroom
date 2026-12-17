import "server-only"
import { prisma } from "@/lib/prisma"
import { checkBrandAccess } from "@/lib/brand-access"

/**
 * The influencer behind a brand's BrandInfluencer row, when the signed-in user
 * belongs to that brand. Null means "not found or not yours" — callers answer
 * 404 either way so row ids can't be probed.
 */
export async function resolveBrandInfluencer(userId: string, brandId: string | null, brandInfluencerId: string | null) {
  if (!brandId || !brandInfluencerId) return null
  if (!(await checkBrandAccess(brandId, userId))) return null
  const bi = await prisma.brandInfluencer.findFirst({
    where: { id: brandInfluencerId, brand_id: brandId },
    select: { influencer: { select: { id: true, handle: true, platform: true, is_draft: true } } },
  })
  return bi?.influencer ?? null
}
