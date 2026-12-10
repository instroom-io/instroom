import "server-only"

import { prisma } from "@/lib/prisma"

/** Questionnaire done, or the account already owns or belongs to a brand. */
export async function isOnboardingComplete(where: { id: string } | { email: string }): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where,
    select: {
      id: true,
      onboarding: { select: { completed_at: true } },
      _count: { select: { brandMembers: true } },
    },
  })
  if (!user) return false
  if (user.onboarding?.completed_at || user._count.brandMembers > 0) return true
  return (await prisma.brand.count({ where: { owner_id: user.id } })) > 0
}
