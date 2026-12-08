import "server-only"

// ─── Instagram brand-post detection ──────────────────────────────────────────
// Finds influencer posts that involve the brand's Instagram account. Posts are
// recorded with source "tagged" (the name predates this rework).
//
// Provider: Scrape Creators (lib/scrapecreators.ts), 1 credit per request.
//
//   1. The BRAND's own grid — newest 12 posts. A collab post (the influencer
//      adds the brand as co-author) shows there, owned by the influencer, and
//      is matched to them by author.
//      The BRAND's Tagged tab — newest 10 posts that photo-tag the brand
//      (needs the numeric user id, looked up once and saved on the add-on).
//   2. Each influencer's OWN feed (newest 12), as a fallback for posts that
//      only @mention the brand in the caption (those reach neither the grid nor
//      the Tagged tab). Influencers already matched in step 1 are skipped; the
//      rest are read least recently checked first, for as long as the daily
//      credit limit allows, so a big list is covered across passes.
//   3. Every candidate is matched to the brand's tracked influencers (card
//      Delivered, or Posted and not Completed). Only a match spends a details
//      call, for the publish date, metrics and media. Posts published before
//      the order shipped are ignored.
//   4. The post is recorded (DetectedPost), its media copied to Cloudinary, and
//      the card updated at the end of the pass, oldest post first.
//
// Called once per brand from runMonitoringPass, which holds the MonitoringLock
// and has already checked the add-on and quota.

import { prisma, withUtf8mb4 } from "@/lib/prisma"
import {
  fetchBrandCollabPosts,
  fetchBrandTaggedPosts,
  fetchInfluencerBrandPosts,
  fetchInstagramPostDetails,
  resolveInstagramUserId,
  searchInstagramHashtag,
  searchInstagramReels,
  normaliseHandle,
  parsePostUrl,
  type TaggedPostRef,
} from "@/lib/scrapecreators"
import type { AddonStatus } from "./addon"
import {
  ESTIMATED_UNITS,
  consumeApiQuota,
  consumePostQuota,
  getQuota,
  remainingApiRequests,
  remainingPostImports,
  settleApiQuota,
} from "./quota"
import { archivePostMedia } from "./media"
import { syncDetectedPostsToCard, usageRightsForNewPost } from "./apply"
import { saveGrantedPostsToDrive } from "./raw-files"

const LOG = "[post-detection:tagged]"

/** Credits reserved for one influencer feed check. */
const INFLUENCER_CHECK_UNITS = ESTIMATED_UNITS.instagramUserPosts

/**
 * Units left untouched by the influencer fallback, so a post it finds can
 * still get its details call in the same pass.
 */
const FALLBACK_RESERVE_UNITS = ESTIMATED_UNITS.instagramPostDetails

/** Hashtags searched per pass — one credit each. */
const MAX_HASHTAG_SEARCHES = 3

/** How far back already-recorded posts are loaded to recognise "seen before". */
const KNOWN_POSTS_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000

export type TaggedTarget = {
  brandInfluencerId: string
  /** Normalised Instagram handle of the influencer. */
  handle: string
  /** Posts published before this don't count (detectionWindowStart). */
  trackingSince: Date
}

export type TaggedPassResult = {
  apiCalls: number
  /** Provider credits spent (credits_charged, else the estimate). */
  units: number
  found: number
  imported: number
  errors: string[]
}

export async function runTaggedPass(
  brandId: string,
  addon: AddonStatus,
  targets: TaggedTarget[],
  /**
   * brandGrid false (a single-influencer "Check now"): skip the brand grid and
   * read only the influencers' own feeds, which show collabs too.
   */
  options?: { brandGrid?: boolean }
): Promise<TaggedPassResult> {
  const result: TaggedPassResult = { apiCalls: 0, units: 0, found: 0, imported: 0, errors: [] }
  const brandHandle = normaliseHandle(addon.instagramUsername)

  const run = await prisma.monitoringRun.create({
    data: { brand_id: brandId, brand_influencer_id: null, status: "running" },
  })

  /** Reserve `units` before a request; false = the daily unit limit would be passed. */
  const reserve = async (units: number) => Boolean(await consumeApiQuota(brandId, units))
  /** Settle a reservation against the credits the provider actually billed. */
  const charge = async (res: { apiCalls: number; units?: number }, reserved: number) => {
    result.apiCalls += res.apiCalls
    result.units += await settleApiQuota(brandId, reserved, res)
  }

  try {
    console.log(
      `${LOG} brand ${brandId}: @${brandHandle} — matching against ${targets.length} influencer(s) ` +
        `[${targets.map((t) => `@${t.handle}`).join(", ")}]`
    )

    // Posts recorded before are skipped without a details call.
    const known = await prisma.detectedPost.findMany({
      where: {
        brand_id: brandId,
        platform: "instagram",
        detected_at: { gte: new Date(Date.now() - KNOWN_POSTS_LOOKBACK_MS) },
      },
      select: { post_url: true },
    })
    const skip = new Set<string>()
    for (const k of known) {
      const parsed = parsePostUrl(k.post_url)
      if (parsed?.platform === "instagram") skip.add(parsed.code)
    }

    const feed = { data: [] as TaggedPostRef[] }
    const addRefs = (refs: TaggedPostRef[]) => {
      for (const ref of refs) {
        if (skip.has(ref.shortcode)) continue
        skip.add(ref.shortcode)
        feed.data.push(ref)
      }
    }

    // ── 1. The brand's own grid (collabs) and Tagged tab (photo tags) ────────
    if (options?.brandGrid !== false) {
      if (!(await reserve(ESTIMATED_UNITS.instagramUserPosts))) throw new Error("Daily API unit limit reached")
      const grid = await fetchBrandCollabPosts(brandHandle, { skip })
      await charge(grid, ESTIMATED_UNITS.instagramUserPosts)
      if (grid.ok) addRefs(grid.data)
      else result.errors.push(`Brand grid request failed: ${grid.error}`)

      // The Tagged tab is addressed by numeric id, looked up once and saved.
      let userId = addon.instagramUserId
      if (!userId && (await reserve(ESTIMATED_UNITS.instagramUserInfo))) {
        const resolved = await resolveInstagramUserId(brandHandle)
        await charge(resolved, ESTIMATED_UNITS.instagramUserInfo)
        if (resolved.ok) {
          userId = resolved.data
          await prisma.postTrackerAddon.update({ where: { brand_id: brandId }, data: { instagram_user_id: userId } })
        } else {
          result.errors.push(`Could not find the brand's Instagram account @${brandHandle}: ${resolved.error}`)
        }
      }
      if (userId && (await reserve(ESTIMATED_UNITS.instagramTaggedPosts))) {
        const tagged = await fetchBrandTaggedPosts(userId, { skip })
        await charge(tagged, ESTIMATED_UNITS.instagramTaggedPosts)
        if (tagged.ok) addRefs(tagged.data)
        else result.errors.push(`Brand tagged posts request failed: ${tagged.error}`)
      }
    }

    // ── 1b. Hashtag and keyword search (one credit each) ────────────────────
    // Finds posts that neither tag nor collab with the brand. Google-indexed,
    // so best-effort. Hashtags are the brand's detection hashtags (max 3 a
    // pass); the keyword is the brand keyword TikTok uses too.
    if (options?.brandGrid !== false) {
      const tags = [...new Set(addon.hashtags.split(/[\s,]+/).map((h) => h.replace(/^#/, "").trim().toLowerCase()).filter(Boolean))]
      for (const tag of tags.slice(0, MAX_HASHTAG_SEARCHES)) {
        if (!(await reserve(ESTIMATED_UNITS.instagramSearch))) break
        const found = await searchInstagramHashtag(tag, { skip })
        await charge(found, ESTIMATED_UNITS.instagramSearch)
        if (found.ok) addRefs(found.data)
        else result.errors.push(`Instagram #${tag} search failed: ${found.error}`)
      }
      const keyword = addon.tiktokKeyword.trim()
      if (keyword && (await reserve(ESTIMATED_UNITS.instagramSearch))) {
        const found = await searchInstagramReels(keyword, { skip })
        await charge(found, ESTIMATED_UNITS.instagramSearch)
        if (found.ok) addRefs(found.data)
        else result.errors.push(`Instagram "${keyword}" search failed: ${found.error}`)
      }
    }

    // ── 2. Fallback: influencers' own feeds, for caption @mentions ───────────
    // Influencers with a new post on the brand grid or Tagged tab are covered.
    const onGrid = new Set(feed.data.map((r) => normaliseHandle(r.author)))
    const pending = targets.filter((t) => !onGrid.has(t.handle))
    if (pending.length) {
      const books = await prisma.postDetectionSetting.findMany({
        where: { brand_influencer_id: { in: pending.map((t) => t.brandInfluencerId) } },
        select: { brand_influencer_id: true, last_synced_at: true },
      })
      const lastChecked = new Map(books.map((b) => [b.brand_influencer_id, b.last_synced_at?.getTime() ?? 0]))
      pending.sort((a, b) => (lastChecked.get(a.brandInfluencerId) ?? 0) - (lastChecked.get(b.brandInfluencerId) ?? 0))

      let checked = 0
      for (const target of pending) {
        // Handle lookup + feed, plus room for one details call afterwards.
        if (remainingApiRequests(await getQuota(brandId)) < INFLUENCER_CHECK_UNITS + FALLBACK_RESERVE_UNITS) break
        if (!(await reserve(INFLUENCER_CHECK_UNITS))) break
        const own = await fetchInfluencerBrandPosts(target.handle, brandHandle, {
          notBefore: target.trackingSince,
          skip,
        })
        await charge(own, INFLUENCER_CHECK_UNITS)
        checked++
        const error = own.ok ? null : `@${target.handle} feed: ${own.error}`.slice(0, 1000)
        if (own.ok) addRefs(own.data)
        else result.errors.push(error!)
        await prisma.postDetectionSetting
          .upsert({
            where: { brand_influencer_id: target.brandInfluencerId },
            create: { brand_influencer_id: target.brandInfluencerId, brand_id: brandId, last_synced_at: new Date(), last_error: error },
            update: { last_synced_at: new Date(), last_error: error },
          })
          .catch(() => {})
      }
      if (checked < pending.length) {
        console.log(
          `${LOG} brand ${brandId}: checked ${checked} of ${pending.length} influencer feed(s) — the rest wait for the next pass (daily unit limit)`
        )
      }
    }

    // ── 4. Match authors to this brand's influencers ─────────────────────────
    const byHandle = new Map(targets.map((t) => [t.handle, t]))
    let unmatched = 0
    let outOfWindow = 0

    for (const ref of feed.data) {
      const target = byHandle.get(normaliseHandle(ref.author))
      if (!target) {
        unmatched++
        continue
      }

      // Already on this influencer — nothing to spend a details call on.
      const exists = await prisma.detectedPost.findFirst({
        where: { brand_influencer_id: target.brandInfluencerId, post_url: ref.postUrl },
        select: { id: true },
      })
      if (exists) continue

      if (remainingPostImports(await getQuota(brandId)) <= 0) {
        result.errors.push("Daily post import limit reached")
        break
      }
      if (!(await reserve(ESTIMATED_UNITS.instagramPostDetails))) {
        result.errors.push("Daily API unit limit reached")
        break
      }

      const details = await fetchInstagramPostDetails(ref.shortcode)
      await charge(details, ESTIMATED_UNITS.instagramPostDetails)
      if (!details.ok) {
        result.errors.push(`@${target.handle} ${ref.postUrl} — ${details.error}`)
        continue
      }
      const { post, media } = details.data

      // Defence in depth: the feed said who posted it; the details must agree.
      const author = normaliseHandle(post.author)
      if (author && author !== target.handle) {
        console.warn(`${LOG} REFUSED ${ref.postUrl} — details say @${author}, feed said @${target.handle}`)
        continue
      }

      // Only posts made after the order shipped are about this collaboration.
      if (!post.publishedAt || post.publishedAt < target.trackingSince) {
        outOfWindow++
        console.log(
          `${LOG} SKIP ${ref.postUrl} — published ${post.publishedAt?.toISOString() ?? "unknown"}, ` +
            `before tracking started ${target.trackingSince.toISOString()}`
        )
        continue
      }
      result.found++

      let detectedId: string
      try {
        // withUtf8mb4: captions routinely carry emoji, which this host's
        // utf8mb3 connections reject (see lib/prisma.ts).
        const created = await withUtf8mb4((tx) =>
          tx.detectedPost.create({
            data: {
              brand_influencer_id: target.brandInfluencerId,
              brand_id: brandId,
              platform: "instagram",
              post_url: ref.postUrl,
              matched_hashtag: null,
              matched_mention: brandHandle,
              external_id: post.externalId,
              author: post.author,
              caption: post.caption,
              published_at: post.publishedAt,
              hashtags: post.hashtags.join(",") || null,
              mentions: post.mentions.join(",") || null,
              like_count: post.likeCount,
              comment_count: post.commentCount,
              view_count: post.viewCount,
              share_count: post.shareCount,
              source: "tagged",
              media_type: media.type,
            },
            select: { id: true },
          })
        )
        detectedId = created.id
      } catch (err) {
        if ((err as { code?: string })?.code === "P2002") continue // a concurrent pass got it first
        throw err
      }
      result.imported++
      await consumePostQuota(brandId, 1)

      const archived = await archivePostMedia({
        brandId,
        handle: target.handle,
        shortcode: ref.shortcode,
        media,
        useDrive: (await usageRightsForNewPost(target.brandInfluencerId, brandId)) === "granted",
      })
      if (archived?.stored.length) {
        await prisma.detectedPost.update({ where: { id: detectedId }, data: { media: archived.stored } })
      }
      if (archived?.failed) {
        result.errors.push(`${ref.postUrl} — ${archived.failed} media item(s) could not be archived`)
      }

      console.log(`${LOG} IMPORTED ${ref.postUrl} for @${target.handle} (${media.type})`)
    }

    // ── Write to the cards, oldest post first ───────────────────────────────
    // Also backfills posts detected earlier that never reached the card (e.g.
    // while it had no free deliverable slot). Slot order = publish order.
    for (const target of targets) {
      await syncDetectedPostsToCard(target.brandInfluencerId, brandId, target.trackingSince)
      await saveGrantedPostsToDrive(target.brandInfluencerId, brandId)
    }

    console.log(
      `${LOG} brand ${brandId}: ${feed.data.length} new candidate post(s), ${unmatched} by non-tracked accounts, ` +
        `${outOfWindow} before shipping, ${result.imported} imported, ${result.apiCalls} api call(s), ${result.units} unit(s)`
    )
  } catch (err) {
    result.errors.push(err instanceof Error ? err.message : "Unknown Instagram detection error")
    console.error(`${LOG} brand ${brandId} failed: ${result.errors[result.errors.length - 1]}`)
  }

  const error = result.errors.length ? result.errors.join("; ").slice(0, 1000) : null
  await prisma.monitoringRun
    .update({
      where: { id: run.id },
      data: {
        status: error ? (result.imported > 0 ? "partial" : "failed") : "success",
        api_calls: result.apiCalls,
        posts_found: result.found,
        posts_imported: result.imported,
        error,
        finished_at: new Date(),
      },
    })
    .catch(() => {})
  await prisma.postTrackerAddon
    .update({
      where: { brand_id: brandId },
      data: { tagged_last_synced_at: new Date(), tagged_last_error: error },
    })
    .catch(() => {})

  return result
}
