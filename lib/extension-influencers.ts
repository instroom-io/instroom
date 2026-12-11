// lib/extension-influencers.ts
// Shared bits of the Chrome extension's influencer routes.

import "server-only"
import { prisma } from "@/lib/prisma"
import { normalizeInfluencerIdentity } from "@/lib/influencer-draft"

export const EXTENSION_PLATFORMS = new Set(["instagram", "tiktok"])

/** Instagram and TikTok usernames: letters, digits, "." and "_", max 30/24. */
const HANDLE_RE = /^[a-z0-9._]{1,30}$/

/** Normalized handle+platform, or null when either is not something we accept. */
export function parseExtensionIdentity(handle: unknown, platform: unknown) {
  if (typeof handle !== "string" || typeof platform !== "string") return null
  const id = normalizeInfluencerIdentity(handle, platform)
  if (!EXTENSION_PLATFORMS.has(id.platform) || !HANDLE_RE.test(id.handle)) return null
  return id
}

/** Where the workspace's Influencers List lives in the app. */
export function influencerListPath(brandId: string) {
  return `/dashboard/manage-influencers?brandId=${encodeURIComponent(brandId)}`
}

/**
 * Is handle+platform on this workspace's list? Includes who added it and when,
 * from the same "influencer.added" activity the sheet's Added By column reads.
 */
export async function findListEntry(brandId: string, handle: string, platform: string) {
  const influencer = await prisma.influencer.findUnique({
    where: { handle_platform: { handle, platform } },
    select: { id: true },
  })
  if (!influencer) return null

  const entry = await prisma.brandInfluencer.findUnique({
    where: { brand_id_influencer_id: { brand_id: brandId, influencer_id: influencer.id } },
    select: { id: true, created_at: true, stage: true },
  })
  if (!entry) return null

  const log = await prisma.activityLog.findFirst({
    where: { brand_id: brandId, action: "influencer.added", entity_type: "brand_influencer", entity_id: entry.id },
    orderBy: { created_at: "asc" },
    select: { user_id: true, created_at: true },
  })
  const user = log
    ? await prisma.user.findUnique({ where: { id: log.user_id }, select: { name: true, email: true } })
    : null

  return {
    brand_influencer_id: entry.id,
    stage: entry.stage,
    added_at: (log?.created_at ?? entry.created_at).toISOString(),
    added_by: user ? user.name || user.email : null,
  }
}
