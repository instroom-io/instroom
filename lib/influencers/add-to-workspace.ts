// lib/influencers/add-to-workspace.ts
//
// The one path that puts an influencer on a workspace's Influencers List.
// Used by the app's own "Add Influencer" (POST /api/influencers/create) and by
// the Chrome extension (POST /api/extension/influencers), so both dedupe the
// same way, store the avatar the same way and log the same "added" activity.
//
// Two steps, kept separate because the create route can also make a global
// influencer without linking it to any workspace:
//
//   findOrCreateInfluencer  the shared Influencer row, unique on handle+platform
//   linkInfluencerToBrand   that workspace's BrandInfluencer row

import "server-only"
import type { Influencer, Prisma } from "@prisma/client"
import { prisma, withUtf8mb4 } from "@/lib/prisma"
import { logActivity } from "@/lib/activity-log"
import { persistAvatarUrl } from "@/lib/avatar-storage.mjs"
import { statsFresh } from "@/lib/discovery-activity.mjs"
import { normalizeInfluencerIdentity } from "@/lib/influencer-draft"
import { num, sharedRowUpdate, text } from "@/lib/influencers/shared-record"

export type InfluencerInput = {
  handle: string
  platform: string
  full_name?: string | null
  email?: string | null
  gender?: string | null
  niche?: string | null
  location?: string | null
  bio?: string | null
  profile_image_url?: string | null
  social_link?: string | null
  follower_count?: number | null
  engagement_rate?: number | null
  avg_likes?: number | null
  avg_comments?: number | null
  avg_views?: number | null
}

/** Is this creator on nobody's list, with stats too old to reuse? */
export async function isStaleAndUnlisted(row: Pick<Influencer, "id" | "stats_checked_at">): Promise<boolean> {
  return !statsFresh(row) && (await prisma.brandInfluencer.count({ where: { influencer_id: row.id } })) === 0
}

/**
 * Find the global influencer for handle+platform, or create it.
 *
 * `refreshStats`: when the row already exists, overwrite its metrics with the
 * values given (fresh numbers from a profile lookup), and fill — never
 * overwrite — its empty profile fields. Without it an existing row is returned
 * untouched, unless it is stale and on nobody's list: removing a creator keeps
 * their shared row, so adding them again must replace the old details.
 */
export async function findOrCreateInfluencer(
  input: InfluencerInput,
  opts: { refreshStats?: boolean } = {}
): Promise<{ influencer: Influencer; isNew: boolean }> {
  const { handle, platform } = normalizeInfluencerIdentity(input.handle, input.platform)

  let influencer = await prisma.influencer.findUnique({
    where: { handle_platform: { handle, platform } },
  })

  if (!influencer) {
    influencer = await prisma.influencer.create({
      data: {
        handle,
        platform,
        full_name: text(input.full_name),
        email: text(input.email),
        gender: text(input.gender),
        niche: text(input.niche),
        location: text(input.location),
        bio: text(input.bio),
        profile_image_url: null, // stored below, once the row has an id
        social_link: text(input.social_link),
        follower_count: Math.round(num(input.follower_count) ?? 0),
        engagement_rate: num(input.engagement_rate) ?? 0,
        avg_likes: Math.round(num(input.avg_likes) ?? 0),
        avg_comments: Math.round(num(input.avg_comments) ?? 0),
        avg_views: Math.round(num(input.avg_views) ?? 0),
      },
    })

    // The avatar arrives as an Instagram/TikTok CDN link, which expires. It is
    // stored on Cloudinary keyed by the influencer id, so it runs after the
    // create; a failure leaves the influencer saved with no avatar.
    const storedAvatar = await persistAvatarUrl(input.profile_image_url, influencer.id)
    if (storedAvatar) {
      influencer = await prisma.influencer.update({
        where: { id: influencer.id },
        data: { profile_image_url: storedAvatar },
      })
    }
    return { influencer, isNew: true }
  }

  const unlisted = await isStaleAndUnlisted(influencer)
  if (!opts.refreshStats && !unlisted) return { influencer, isNew: false }

  const update: Prisma.InfluencerUpdateInput = sharedRowUpdate(influencer, input, {
    replaceProfile: unlisted,
    zeroIsBlank: !opts.refreshStats,
  })
  if (unlisted || !influencer.profile_image_url) {
    const storedAvatar = await persistAvatarUrl(input.profile_image_url, influencer.id)
    if (storedAvatar) update.profile_image_url = storedAvatar
  }

  if (Object.keys(update).length) {
    const args = { where: { id: influencer.id }, data: update }
    try {
      // Emoji need the utf8mb4 session — see the brand influencer PUT route.
      influencer = /[\u{10000}-\u{10FFFF}]/u.test(JSON.stringify(update))
        ? await withUtf8mb4((tx) => tx.influencer.update(args))
        : await prisma.influencer.update(args)
    } catch (err) {
      // The stored details still work; a failed refresh must not block the add.
      console.error(`Refreshing influencer ${args.where.id} failed:`, err)
    }
  }
  return { influencer, isNew: false }
}

/**
 * Put `influencerId` on `brandId`'s list. Idempotent: an existing membership is
 * kept exactly as it is (stage, status, notes), so re-adding never resets
 * someone's pipeline position. Returns whether this call created it.
 *
 * The upsert lets the unique (brand_id, influencer_id) key arbitrate two adds
 * that land together; only the call that actually created the row logs
 * "influencer.added".
 */
export async function linkInfluencerToBrand(args: {
  brandId: string
  influencerId: string
  userId: string
  method: string
  handle: string
  platform: string
  isNewGlobal: boolean
}): Promise<{ brandInfluencerId: string; created: boolean }> {
  const { brandId, influencerId, userId } = args

  const before = await prisma.brandInfluencer.findUnique({
    where: { brand_id_influencer_id: { brand_id: brandId, influencer_id: influencerId } },
    select: { id: true },
  })

  const brandInfluencer = await prisma.brandInfluencer.upsert({
    where: { brand_id_influencer_id: { brand_id: brandId, influencer_id: influencerId } },
    create: { brand_id: brandId, influencer_id: influencerId, contact_status: "not_contacted", stage: 1 },
    update: {},
    select: { id: true },
  })

  const created = !before

  if (created) {
    // Awaited: the next save reads this log.
    await logActivity({
      brandId,
      userId,
      action: "influencer.added",
      entityType: "brand_influencer",
      entityId: brandInfluencer.id,
      details: {
        method: args.method,
        handle: args.handle,
        platform: args.platform,
        is_new_global: args.isNewGlobal,
      },
    }).catch(console.error)
  }

  return { brandInfluencerId: brandInfluencer.id, created }
}
