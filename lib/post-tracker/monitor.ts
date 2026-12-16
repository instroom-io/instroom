import "server-only"

// ─── Automatic post detection engine ─────────────────────────────────────────
// Instagram tagged posts: when the brand has set its Instagram account, ONE
// request for the newest posts that tag it, matched to the brand's influencers
// by author (lib/post-tracker/tagged.ts).
//
// TikTok keyword: when the brand has set a TikTok keyword, ONE search for the
// videos matching it, matched to the brand's influencers by author
// (lib/post-tracker/tiktok.ts).
//
// The older caption route — polling each influencer's own feed for a
// hashtag/mention (pollInfluencer below) — is disabled by
// CAPTION_DETECTION_ENABLED.
//
// All routes only look for posts while a card is Delivered, or Posted and not yet
// Completed, and both write to the card through recordPostOnInfluencer.
//
// Invariants:
//   • Nothing runs for a brand without an active add-on (checked per brand).
//   • Nothing spends a provider request without quota (checked per request).
//   • A post is never imported twice (unique index + pre-check).
//   • A failure for one influencer never aborts the others.
//   • A post is only ever attributed to the influencer who published it.
//
// ── Why this polls accounts, not hashtags ────────────────────────────────────
// It used to call searchPostsByHashtag() for each configured term. That endpoint
// is GLOBAL: /instagram/hashtag/posts returns whoever most recently used the
// tag. The only acceptance test was matchPost(), which checks that the caption
// contains a monitored term — it never checked WHO published the post. So any
// stranger's post carrying #yourbrand was imported and attributed to whichever
// influencer happened to have that tag configured, and every influencer sharing
// a tag received the same borrowed posts.
//
// The account endpoints are addressed to one account (Instagram by resolved
// numeric user_id, TikTok by username), so they cannot return another person's
// post. The configured hashtags/mentions still decide which of that influencer's
// posts count — they are now filters over their own feed rather than the search
// target. Authorship is then re-verified locally before any import.
//
// Callers: app/api/post-tracker/detection/run/route.ts (the "Check now" button)
// and app/api/cron/post-detection/route.ts (kept, but currently unscheduled —
// see that file). Safe to call concurrently: the caller holds the
// MonitoringLock.

import { prisma, withUtf8mb4 } from "@/lib/prisma"
import {
  fetchAccountPosts,
  normaliseHandle,
  isScrapeCreatorsConfigured,
  type SocialPlatform,
  type SocialPost,
} from "@/lib/scrapecreators"
import { getAddonStatus } from "./addon"
import { ESTIMATED_UNITS, consumeApiQuota, consumePostQuota, getQuota, remainingPostImports, settleApiQuota } from "./quota"
import { isTrackedForDetection, parseDetails, recordPostOnInfluencer } from "./apply"
import { detectionWindowStart } from "@/lib/post-tracker-status"
import { isScheduleDue, localNow } from "./schedule"
import { runTaggedPass, type TaggedTarget } from "./tagged"
import { runTikTokKeywordPass, type KeywordTarget } from "./tiktok"

const LOG = "[post-detection]"

/**
 * Caption matching (each influencer's own feed, filtered by hashtag/mention —
 * pollInfluencer below) is switched OFF, per the product decision of
 * 2026-10-21: Instagram uses tagged posts and TikTok uses a brand keyword
 * search instead. The code is kept, not deleted, so it can be re-enabled here.
 */
const CAPTION_DETECTION_ENABLED = false

/** Platforms queried when a setting doesn't name its own. */
export const MONITORED_PLATFORMS: SocialPlatform[] = ["instagram", "tiktok"]

/** Don't re-poll an influencer more often than this. */
export const MIN_POLL_INTERVAL_MS = 5 * 60 * 1000

/** Posts requested per provider call — small, to stretch the testing quota. */
const RESULTS_PER_QUERY = 10

/**
 * Fallback monitoring window, used only for a row with no shipped_at or
 * delivered_at to anchor on (legacy data).
 *
 * The normal cutoff is the moment the row entered In-Transit (`shipped_at`):
 * only posts published AFTER the order shipped can be about this collaboration,
 * so anything older in the influencer's feed is never imported. See
 * `trackingSince` in runMonitoringPass.
 */
const MAX_POST_AGE_MS = 30 * 24 * 60 * 60 * 1000

export type MonitorSummary = {
  brandsConsidered: number
  influencersPolled: number
  apiCalls: number
  postsFound: number
  postsImported: number
  skipped: string[]
  errors: string[]
}

function parseList(value: string | null | undefined): string[] {
  if (!value) return []
  return Array.from(
    new Set(
      value
        .split(/[,\s]+/)
        .map((v) => v.replace(/^[#@]/, "").trim().toLowerCase())
        .filter(Boolean)
    )
  )
}

function parsePlatforms(value: string | null | undefined): SocialPlatform[] {
  const wanted = parseList(value)
  if (wanted.length === 0) return MONITORED_PLATFORMS
  return MONITORED_PLATFORMS.filter((p) => wanted.includes(p))
}

/** Does this post actually reference one of the monitored terms? */
function matchPost(
  post: SocialPost,
  hashtags: string[],
  mentions: string[]
): { hashtag: string | null; mention: string | null } | null {
  const postTags = post.hashtags.map((h) => h.toLowerCase())
  const postMentions = post.mentions.map((m) => m.toLowerCase())
  const caption = (post.caption ?? "").toLowerCase()

  // Caption fallback covers providers that return the text but no parsed
  // entities — without it a genuine match would be dropped.
  const hashtag =
    hashtags.find((t) => postTags.includes(t) || caption.includes(`#${t}`)) ?? null
  const mention =
    mentions.find((m) => postMentions.includes(m) || caption.includes(`@${m}`)) ?? null

  if (!hashtag && !mention) return null
  return { hashtag, mention }
}

/**
 * Is this post actually published by the influencer being polled?
 *
 * The account endpoint already guarantees it, so this is defence in depth
 * against a provider payload that mixes in anything else (a suggested post, a
 * reshare, a changed response shape). A post whose author is present and does
 * NOT match the influencer's handle is refused — it belongs to somebody else.
 *
 * When the payload carries no author at all the post is accepted: the request
 * was addressed to this account's feed, and the missing field is the provider
 * omitting data rather than evidence of different authorship. Every such case is
 * logged so it stays visible.
 */
function isAuthoredBy(post: SocialPost, handle: string): boolean {
  const author = normaliseHandle(post.author)
  if (!author) {
    console.log(
      `${LOG} post ${post.postUrl} carries no author field — accepted on the strength of the ` +
        `account-scoped request for @${handle}`
    )
    return true
  }
  return author === handle
}

/**
 * The influencer's own social account, as recorded in the app.
 *
 * `Influencer.handle` + `Influencer.platform` is the only account data the app
 * holds (they are unique together), and it is what the rest of the product shows
 * as the influencer's account. Nothing here invents or defaults a handle: an
 * influencer without one is reported, not searched.
 */
async function resolveInfluencerAccount(brandInfluencerId: string, brandId: string): Promise<
  | { ok: true; handle: string; platform: SocialPlatform | null; rawPlatform: string }
  | { ok: false; error: string }
> {
  // Scoped by brand as well as id — the same guard the API routes use, so a
  // setting row pointing outside its brand can never pull another brand's data.
  const row = await prisma.brandInfluencer.findFirst({
    where: { id: brandInfluencerId, brand_id: brandId },
    select: { influencer: { select: { handle: true, platform: true } } },
  })

  if (!row?.influencer) {
    return { ok: false, error: "influencer record not found for this workspace — nothing to monitor" }
  }

  const handle = normaliseHandle(row.influencer.handle)
  if (!handle) {
    return {
      ok: false,
      error: "no social account handle recorded for this influencer — add their handle to enable detection",
    }
  }

  const rawPlatform = (row.influencer.platform ?? "").trim()
  const platform = MONITORED_PLATFORMS.find((p) => p === rawPlatform.toLowerCase()) ?? null
  return { ok: true, handle, platform, rawPlatform }
}

/**
 * Poll one influencer. Returns counters; never throws — a provider or DB error
 * is recorded against this influencer and the caller moves on.
 */
async function pollInfluencer(
  setting: {
    /** Null when this influencer has no bookkeeping row yet. */
    id: string | null
    brand_id: string
    brand_influencer_id: string
    /** Legacy per-influencer values — fallback only, see `brandConfig`. */
    hashtags: string | null
    mentions: string | null
    platforms: string | null
    /**
     * When tracking started for this row — its In-Transit date (shipped_at),
     * else delivered_at. Posts published before this are never imported.
     * Null only for legacy rows with neither date.
     */
    tracking_since: Date | null
  },
  /**
   * What the BRAND configured, which is the source of truth now that detection
   * is a brand-level feature. The same hashtags and mentions are used for every
   * influencer handle the brand monitors.
   */
  brandConfig: { hashtags: string; mentions: string }
): Promise<{ apiCalls: number; found: number; imported: number; error?: string }> {
  // Brand config wins; the per-influencer columns are read only when the brand
  // has none, so brands set up before those columns existed keep working.
  const hashtags = parseList(brandConfig.hashtags || setting.hashtags)
  const mentions = parseList(brandConfig.mentions || setting.mentions)
  const platforms = parsePlatforms(setting.platforms)

  console.log(
    `${LOG} influencer ${setting.brand_influencer_id}: hashtags=[${hashtags.join(", ") || "none"}] ` +
      `mentions=[${mentions.join(", ") || "none"}] platforms=[${platforms.join(", ")}]`
  )

  /**
   * Record this pass's outcome against the influencer.
   *
   * Upsert by brand_influencer_id (which is @unique), not update by id: the
   * target list is derived from BrandInfluencer now, so an influencer that has
   * just reached In-Transit has no bookkeeping row yet and one update() would
   * throw P2025 before its first poll ever ran.
   */
  const recordPass = (last_error: string | null) =>
    prisma.postDetectionSetting
      .upsert({
        where: { brand_influencer_id: setting.brand_influencer_id },
        create: {
          brand_influencer_id: setting.brand_influencer_id,
          brand_id: setting.brand_id,
          last_synced_at: new Date(),
          last_error,
        },
        update: { last_synced_at: new Date(), last_error },
      })
      .catch(() => {})

  /** Record the reason and stop, without spending a provider request. */
  const abort = async (msg: string) => {
    console.warn(`${LOG} influencer ${setting.brand_influencer_id}: ${msg}`)
    await recordPass(msg)
    return { apiCalls: 0, found: 0, imported: 0, error: msg }
  }

  if (hashtags.length === 0 && mentions.length === 0) {
    return abort("no hashtags or mentions configured — nothing to search")
  }

  // ── The search target: this influencer's own account ──────────────────────
  const account = await resolveInfluencerAccount(setting.brand_influencer_id, setting.brand_id)
  if (!account.ok) {
    // Same shape as the missing-terms case above: recorded on the setting and
    // surfaced to the UI, with no broad search as a consolation.
    return abort(account.error)
  }

  if (!account.platform) {
    return abort(
      `influencer's platform "${account.rawPlatform || "unknown"}" is not supported for detection ` +
        `(supported: ${MONITORED_PLATFORMS.join(", ")})`
    )
  }

  // A platform allow-list on the setting can narrow this, never widen it: the
  // influencer has exactly one recorded account, so that platform is the ceiling.
  if (!platforms.includes(account.platform)) {
    return abort(
      `influencer's account is on ${account.platform}, which this setting's platform filter ` +
        `[${platforms.join(", ")}] excludes — nothing to search`
    )
  }

  console.log(
    `${LOG} influencer ${setting.brand_influencer_id}: polling ONLY @${account.handle} on ${account.platform}`
  )

  const run = await prisma.monitoringRun.create({
    data: {
      brand_id: setting.brand_id,
      brand_influencer_id: setting.brand_influencer_id,
      status: "running",
    },
  })

  let apiCalls = 0
  let found = 0
  let imported = 0
  const errors: string[] = []

  try {
    // ONE query: this influencer's own account feed. The configured terms are
    // applied to the result rather than issued as separate global searches, so
    // the request count no longer scales with the number of terms — and no
    // request can reach another account's posts.
    const queries: { platform: SocialPlatform; handle: string }[] = [
      { platform: account.platform, handle: account.handle },
    ]

    for (const q of queries) {
      const label = `@${q.handle} on ${q.platform}`
      // One feed request either way (1 credit).
      const estimate = q.platform === "instagram" ? ESTIMATED_UNITS.instagramUserPosts : ESTIMATED_UNITS.tiktokUserPosts
      const reserved = await consumeApiQuota(setting.brand_id, estimate)
      if (!reserved) {
        const msg = "Daily API unit limit reached"
        console.warn(`${LOG} ${msg} for brand ${setting.brand_id} — stopping this influencer.`)
        errors.push(msg)
        break
      }
      console.log(
        `${LOG} quota consumed: API ${reserved.apiRequests}/${reserved.apiLimit}, ` +
          `posts ${reserved.postsImported}/${reserved.postLimit}`
      )

      // The window is passed INTO the provider request layer so pagination can
      // stop as soon as the feed drops out of it, rather than fetching pages of
      // old posts and discarding them here. It starts when the order went
      // In-Transit, so only posts made after shipping are ever picked up.
      const notBefore = setting.tracking_since ?? new Date(Date.now() - MAX_POST_AGE_MS)

      const res = await fetchAccountPosts(q.platform, q.handle, RESULTS_PER_QUERY, { notBefore })

      // Reconcile the estimate with the credits the provider actually billed.
      apiCalls += res.apiCalls
      await settleApiQuota(setting.brand_id, estimate, res)

      if (!res.ok) {
        errors.push(`${label} — ${res.error}`)
        continue
      }

      let unmatched = 0
      let outOfWindow = 0
      let wrongAuthor = 0
      // res.data arrives newest-first (sorted on the provider timestamp), so the
      // newest eligible posts are considered before older ones and the import
      // quota is spent on the freshest content.
      for (const post of res.data) {
        // Attribution gate — FIRST, before matching, quota or import. A post is
        // only ever recorded against the influencer who published it.
        if (!isAuthoredBy(post, q.handle)) {
          wrongAuthor++
          console.warn(
            `${LOG} REFUSED ${post.postUrl} — published by @${normaliseHandle(post.author)}, ` +
              `not by @${q.handle}. Not attributed to influencer ${setting.brand_influencer_id}.`
          )
          continue
        }

        const match = matchPost(post, hashtags, mentions)
        if (!match) {
          unmatched++
          continue
        }

        // Second line of defence — the client already filters, but an undated or
        // out-of-window post must never consume the import quota.
        if (!post.publishedAt || post.publishedAt < notBefore) {
          outOfWindow++
          console.log(
            `${LOG} SKIP (published before tracking start ${notBefore.toISOString()}) ${post.platform} ${post.postUrl} ` +
              `published=${post.publishedAt?.toISOString() ?? "unknown"}`
          )
          continue
        }
        found++

        // Re-read quota per post: another influencer in this same pass may have
        // consumed the remaining allowance.
        if (remainingPostImports(await getQuota(setting.brand_id)) <= 0) {
          errors.push("Daily post import limit reached")
          break
        }

        try {
          // The unique index on (brand_influencer_id, post_url) is the real
          // guard; `create` + P2002 catch means a concurrent pass inserting the
          // same post is a no-op rather than a duplicate.
          // withUtf8mb4: this host's init_connect pins every new connection to
          // utf8mb3, so a caption containing an emoji fails with MySQL 3988.
          // The wrapper pins one connection with SET NAMES utf8mb4 and runs the
          // insert on it — same create(), same data, nothing sanitised.
          await withUtf8mb4((tx) => tx.detectedPost.create({
            data: {
              brand_influencer_id: setting.brand_influencer_id,
              brand_id: setting.brand_id,
              platform: post.platform,
              post_url: post.postUrl,
              matched_hashtag: match.hashtag,
              matched_mention: match.mention,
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
            },
          }))
          imported++
          await consumePostQuota(setting.brand_id, 1)
          // Carry the detection into the influencer's own record, so the Post
          // Tracker card actually moves. Recording a DetectedPost row was all
          // this did before: the post appeared under "Recently detected posts"
          // but Post URL stayed empty and the card stayed in Delivered until
          // somebody dragged the post onto the field by hand.
          await recordPostOnInfluencer(setting.brand_influencer_id, setting.brand_id, post)
          console.log(`${LOG} IMPORTED published=${post.publishedAt?.toISOString()} ${post.platform} ${post.postUrl} (matched ${match.hashtag ? `#${match.hashtag}` : `@${match.mention}`})`)
        } catch (err) {
          const code = (err as { code?: string })?.code
          if (code === "P2002") {
            // Already imported — expected on every re-poll, not an error.
            console.log(`${LOG} duplicate, skipped: ${post.postUrl}`)
            continue
          }
          // A genuine DB failure must be visible, not folded into "no posts".
          console.error(`${LOG} DB IMPORT FAILED for ${post.postUrl}:`, err)
          throw err
        }
      }

      if (outOfWindow > 0) {
        console.log(`${LOG} ${label} — ${outOfWindow} matching post(s) skipped as published before tracking started`)
      }

      if (wrongAuthor > 0) {
        console.warn(`${LOG} ${label} — ${wrongAuthor} post(s) refused because another account published them`)
      }

      if (unmatched > 0) {
        console.log(
          `${LOG} ${label} — ${unmatched} of this influencer's own post(s) carried none of the monitored ` +
            `terms [${[...hashtags.map((h) => `#${h}`), ...mentions.map((m) => `@${m}`)].join(", ")}], so they were not imported`
        )
      }
    }

    const error = errors.length ? errors.join("; ").slice(0, 1000) : null
    await prisma.$transaction([
      prisma.monitoringRun.update({
        where: { id: run.id },
        data: {
          status: error ? (imported > 0 ? "partial" : "failed") : "success",
          api_calls: apiCalls,
          posts_found: found,
          posts_imported: imported,
          error,
          finished_at: new Date(),
        },
      }),
    ])
    // Outside the transaction: recordPass swallows its own failure (bookkeeping
    // must never fail a pass), which makes it a plain promise rather than the
    // PrismaPromise $transaction requires.
    await recordPass(error ?? null)

    return { apiCalls, found, imported, error: error ?? undefined }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown monitoring error"
    console.error(`${LOG} influencer ${setting.brand_influencer_id} failed: ${message}`)
    await prisma.monitoringRun
      .update({
        where: { id: run.id },
        data: {
          status: "failed",
          api_calls: apiCalls,
          posts_found: found,
          posts_imported: imported,
          error: message.slice(0, 1000),
          finished_at: new Date(),
        },
      })
      .catch(() => {})
    await recordPass(message.slice(0, 1000))
    return { apiCalls, found, imported, error: message }
  }
}

/**
 * One monitoring pass over every enabled influencer whose brand has an active
 * add-on and remaining quota.
 */
export async function runMonitoringPass(options?: {
  brandId?: string
  force?: boolean
  /**
   * Cron mode: each platform runs only when its daily schedule is due for the
   * brand (lib/post-tracker/schedule.ts), and is then marked done for today.
   */
  scheduled?: boolean
  /**
   * "Check now" from one influencer's profile: poll only this BrandInfluencer,
   * on its own platform (Instagram or TikTok), not the whole brand.
   */
  brandInfluencerId?: string
}): Promise<MonitorSummary> {
  const summary: MonitorSummary = {
    brandsConsidered: 0,
    influencersPolled: 0,
    apiCalls: 0,
    postsFound: 0,
    postsImported: 0,
    skipped: [],
    errors: [],
  }

  const startedAt = Date.now()
  console.log(
    `${LOG} ===== PASS START ${new Date().toISOString()} ` +
      `brandId=${options?.brandId ?? "(all)"} force=${options?.force ? "yes" : "no"} =====`
  )

  if (!isScrapeCreatorsConfigured()) {
    const msg = "Scrape Creators API key is not configured (set SCRAPECREATORS_API_KEY)"
    summary.errors.push(msg)
    console.error(`${LOG} ABORTED — ${msg}`)
    // Persist the abort so the failure is visible in the database and not only
    // in whichever log stream happened to be attached at the time.
    if (options?.brandId) {
      await prisma.monitoringRun
        .create({
          data: {
            brand_id: options.brandId,
            status: "failed",
            error: msg,
            finished_at: new Date(),
          },
        })
        .catch(() => {})
    }
    return summary
  }

  const staleBefore = new Date(Date.now() - MIN_POLL_INTERVAL_MS)

  // ── Who gets polled ─────────────────────────────────────────────────────
  // Detection is a PAID BRAND-LEVEL feature, not a per-influencer opt-in. So
  // the target list is derived, not configured: every influencer whose card is
  // Delivered, or Posted and not yet Completed (isTrackedForDetection), for
  // every brand whose add-on is active. Nobody has to switch anything on per
  // influencer, and nothing is missed because a toggle was forgotten.
  //
  // The column is read the way the board reads it — product_details.closedStatus
  // first, then the stage — so a card is tracked exactly while it shows as
  // Delivered or Posted. Only posts published after the order shipped count
  // (tracking_since below), so the influencer's older posts are never picked up.
  //
  // PostDetectionSetting is still read, but only for what it is now: per-handle
  // BOOKKEEPING. `last_synced_at` paces the poll interval and `last_error`
  // carries the last failure. Its legacy `hashtags`/`mentions` are used as a
  // fallback so brands configured before the brand-level columns existed keep
  // working with no data migration.
  const stageRows = await prisma.brandInfluencer.findMany({
    where: {
      stage: { gte: 6 },
      influencer: { is_draft: false },
      ...(options?.brandId ? { brand_id: options.brandId } : {}),
      ...(options?.brandInfluencerId ? { id: options.brandInfluencerId } : {}),
    },
    select: {
      id: true,
      brand_id: true,
      stage: true,
      shipped_at: true,
      delivered_at: true,
      product_details: true,
      influencer: { select: { handle: true, platform: true } },
    },
  })
  const candidateRows = stageRows.filter((row) => {
    const details = parseDetails(row.product_details)
    return details !== null && isTrackedForDetection(row.stage, details)
  })

  if (candidateRows.length === 0) {
    console.log(`${LOG} no influencers in Delivered or Posted (not completed) — nothing to poll`)
  }

  // Bookkeeping rows for those influencers, in one query.
  const bookkeeping = candidateRows.length
    ? await prisma.postDetectionSetting.findMany({
        where: { brand_influencer_id: { in: candidateRows.map((r) => r.id) } },
        select: {
          id: true,
          brand_influencer_id: true,
          hashtags: true,
          mentions: true,
          platforms: true,
          last_synced_at: true,
        },
      })
    : []
  const bookByInfluencer = new Map(bookkeeping.map((b) => [b.brand_influencer_id, b]))

  /** Caption-route bookkeeping shape for one influencer. */
  const toSetting = (row: (typeof candidateRows)[number]) => {
    const book = bookByInfluencer.get(row.id)
    return {
      // Null when this influencer has no bookkeeping row yet — pollInfluencer
      // upserts by brand_influencer_id, so it does not need one to exist.
      id: book?.id ?? null,
      brand_id: row.brand_id,
      brand_influencer_id: row.id,
      // Legacy per-influencer values, used only as a fallback below.
      hashtags: book?.hashtags ?? null,
      mentions: book?.mentions ?? null,
      platforms: book?.platforms ?? null,
      tracking_since: detectionWindowStart(row.shipped_at),
      last_synced_at: book?.last_synced_at ?? null,
    }
  }

  const isInstagram = (row: (typeof candidateRows)[number]) =>
    (row.influencer.platform ?? "").trim().toLowerCase() === "instagram"
  const isTikTok = (row: (typeof candidateRows)[number]) =>
    (row.influencer.platform ?? "").trim().toLowerCase() === "tiktok"

  // Group by brand so the add-on and quota checks happen once per brand rather
  // than once per influencer.
  const byBrand = new Map<string, typeof candidateRows>()
  for (const row of candidateRows) {
    const list = byBrand.get(row.brand_id) ?? []
    list.push(row)
    byBrand.set(row.brand_id, list)
  }

  for (const [brandId, brandRows] of byBrand) {
    summary.brandsConsidered++

    // getAddonStatus, not isAddonActive: the same row carries the gate AND the
    // brand's detection config, so one read answers both. The add-on being
    // active is what enables detection for every tracked influencer of this
    // brand — there is no per-influencer switch.
    const addon = await getAddonStatus(brandId)
    if (!addon.active) {
      summary.skipped.push(`${brandId}: add-on not active`)
      continue
    }
    // The brand-wide switch on the card. Off = no detection for any of this
    // brand's influencers, from the cron or "Check now".
    if (!addon.detectionEnabled) {
      summary.skipped.push(`${brandId}: Automatic Post Detection switched off`)
      continue
    }

    const quota = await getQuota(brandId)
    if (quota.apiExhausted) {
      summary.skipped.push(`${brandId}: daily API unit limit reached`)
      continue
    }
    if (quota.postsExhausted) {
      summary.skipped.push(`${brandId}: daily post import limit reached`)
      continue
    }

    // ── Instagram: posts that involve the brand ─────────────────────────────
    // With the brand's account set, its Instagram influencers are covered by
    // runTaggedPass (brand grid + influencer feeds, see tagged.ts) and are NOT
    // also polled one by one below.
    const useTagged = Boolean(addon.instagramUsername.trim())
    if (useTagged) {
      const targets: TaggedTarget[] = brandRows
        .filter(isInstagram)
        .map((row) => ({
          brandInfluencerId: row.id,
          handle: normaliseHandle(row.influencer.handle),
          trackingSince: detectionWindowStart(row.shipped_at),
        }))
        .filter((t) => t.handle)
      const due = options?.scheduled
        ? isScheduleDue(addon.igScheduleTime, addon.igLastScheduledDate, addon.scheduleTimezone)
        : options?.force || !addon.taggedLastSyncedAt || addon.taggedLastSyncedAt < staleBefore

      // A scheduled run counts for today even if it finds nothing or fails, so
      // a broken provider can't trigger a retry on every 15-minute tick.
      if (options?.scheduled && due) await markScheduledRun(brandId, "instagram", addon.scheduleTimezone)

      if (targets.length && due) {
        // The brand grid is read even for a one-influencer check: influencer
        // feeds aren't in date order (since Oct 2026), so a recent collab can
        // sit past the posts we read there, while the brand grid shows it near
        // the top (seen: @mollyheywoodmuir's DfPRu3Xpfg3 was 8th on her feed,
        // 2nd on @awesomemaps).
        const result = await runTaggedPass(brandId, addon, targets)
        summary.influencersPolled += targets.length
        summary.apiCalls += result.apiCalls
        summary.postsFound += result.found
        summary.postsImported += result.imported
        for (const e of result.errors) summary.errors.push(`${brandId} (tagged posts): ${e}`)
      } else if (targets.length) {
        summary.skipped.push(
          options?.scheduled
            ? `${brandId}: Instagram not due (daily at ${addon.igScheduleTime} ${addon.scheduleTimezone})`
            : `${brandId}: tagged posts checked within the last ${MIN_POLL_INTERVAL_MS / 60000} minutes`
        )
      } else {
        summary.skipped.push(`${brandId}: no Instagram influencers in Delivered or Posted`)
      }
    } else {
      summary.skipped.push(`${brandId}: no brand Instagram account set`)
    }

    // ── TikTok: videos matching the brand's keyword ─────────────────────────
    // One keyword search covers every TikTok influencer of the brand; they are
    // not also polled one by one below.
    const useKeyword = Boolean(addon.tiktokKeyword.trim())
    if (useKeyword) {
      const targets: KeywordTarget[] = brandRows
        .filter(isTikTok)
        .map((row) => ({
          brandInfluencerId: row.id,
          handle: normaliseHandle(row.influencer.handle),
          trackingSince: detectionWindowStart(row.shipped_at),
        }))
        .filter((t) => t.handle)
      const due = options?.scheduled
        ? isScheduleDue(addon.tiktokScheduleTime, addon.tiktokLastScheduledDate, addon.scheduleTimezone)
        : options?.force || !addon.keywordLastSyncedAt || addon.keywordLastSyncedAt < staleBefore
      if (options?.scheduled && due) await markScheduledRun(brandId, "tiktok", addon.scheduleTimezone)

      if (targets.length && due) {
        const result = await runTikTokKeywordPass(brandId, addon, targets)
        summary.influencersPolled += targets.length
        summary.apiCalls += result.apiCalls
        summary.postsFound += result.found
        summary.postsImported += result.imported
        for (const e of result.errors) summary.errors.push(`${brandId} (TikTok keyword): ${e}`)
      } else if (targets.length) {
        summary.skipped.push(
          options?.scheduled
            ? `${brandId}: TikTok not due (daily at ${addon.tiktokScheduleTime} ${addon.scheduleTimezone})`
            : `${brandId}: TikTok keyword checked within the last ${MIN_POLL_INTERVAL_MS / 60000} minutes`
        )
      } else {
        summary.skipped.push(`${brandId}: no TikTok influencers in Delivered or Posted`)
      }
    } else {
      summary.skipped.push(`${brandId}: no TikTok keyword set`)
    }

    if (!CAPTION_DETECTION_ENABLED) continue

    // ── Everything else: each influencer's own feed, caption-matched ────────
    // The poll interval still applies: an influencer polled within
    // MIN_POLL_INTERVAL_MS is skipped unless force=true.
    const brandSettings = brandRows
      .filter((row) => !(useTagged && isInstagram(row)))
      .filter((row) => !(useKeyword && isTikTok(row)))
      .filter((row) => {
        if (options?.force) return true
        const last = bookByInfluencer.get(row.id)?.last_synced_at
        return !last || last < staleBefore
      })
      .map(toSetting)
      // Oldest first, so a long backlog is worked through fairly.
      .sort((a, b) => (a.last_synced_at?.getTime() ?? 0) - (b.last_synced_at?.getTime() ?? 0))
    if (brandSettings.length === 0) continue

    // Nothing to match on. Skipped before any provider request, since a pass
    // with no hashtag and no mention can only ever return nothing.
    if (!addon.hashtags.trim() && !addon.mentions.trim()) {
      const anyLegacy = brandSettings.some((x) => (x.hashtags ?? "").trim() || (x.mentions ?? "").trim())
      if (!anyLegacy) {
        summary.skipped.push(`${brandId}: no hashtags or mentions configured for caption matching`)
        continue
      }
    }

    const quotaBeforeCaption = await getQuota(brandId)
    if (quotaBeforeCaption.apiExhausted || quotaBeforeCaption.postsExhausted) {
      summary.skipped.push(`${brandId}: quota reached before caption matching`)
      continue
    }

    for (const setting of brandSettings) {
      const result = await pollInfluencer(setting, {
        hashtags: addon.hashtags,
        mentions: addon.mentions,
      })
      summary.influencersPolled++
      summary.apiCalls += result.apiCalls
      summary.postsFound += result.found
      summary.postsImported += result.imported
      if (result.error) summary.errors.push(`${setting.brand_influencer_id}: ${result.error}`)

      // Stop early once this brand is out of allowance — the remaining
      // influencers will be picked up on the next pass.
      const after = await getQuota(brandId)
      if (after.apiExhausted || after.postsExhausted) {
        summary.skipped.push(`${brandId}: quota reached mid-pass`)
        break
      }
    }
  }

  console.log(
    `${LOG} ===== PASS COMPLETE in ${Date.now() - startedAt}ms — brands=${summary.brandsConsidered} ` +
      `influencers=${summary.influencersPolled} apiCalls=${summary.apiCalls} found=${summary.postsFound} ` +
      `imported=${summary.postsImported} skipped=${summary.skipped.length} errors=${summary.errors.length} =====`
  )
  // Never finish "successfully" without saying why nothing happened.
  if (summary.apiCalls === 0) {
    console.warn(
      `${LOG} NO API REQUESTS WERE MADE. Reasons collected: ` +
        `${[...summary.skipped, ...summary.errors].join(" | ") || "no enabled settings were due for polling"}`
    )
  }
  for (const s of summary.skipped) console.warn(`${LOG} skipped — ${s}`)
  for (const e of summary.errors) console.error(`${LOG} error — ${e}`)

  return summary
}

/* ── Distributed lock ─────────────────────────────────────────────────────── */
// Prevents overlapping passes across serverless instances or a manual trigger
// racing the cron. Expiry is what makes it crash-safe: a dead holder's lock is
// reclaimed instead of wedging the job forever.

const LOCK_KEY = "post-detection"
const LOCK_TTL_MS = 10 * 60 * 1000

export async function acquireMonitoringLock(holder: string): Promise<boolean> {
  const now = new Date()
  const expiresAt = new Date(now.getTime() + LOCK_TTL_MS)

  try {
    await prisma.monitoringLock.create({
      data: { key: LOCK_KEY, locked_at: now, expires_at: expiresAt, holder },
    })
    return true
  } catch {
    // Row exists. Take it over only if the current holder's lease has expired.
    const result = await prisma.monitoringLock.updateMany({
      where: { key: LOCK_KEY, expires_at: { lt: now } },
      data: { locked_at: now, expires_at: expiresAt, holder },
    })
    return result.count > 0
  }
}

export async function releaseMonitoringLock(holder: string): Promise<void> {
  // Scoped to this holder so a slow run can't release a lock someone else took
  // over after its lease expired.
  await prisma.monitoringLock.deleteMany({ where: { key: LOCK_KEY, holder } }).catch(() => {})
}

/** Record that a platform's scheduled run happened today (brand-local date). */
async function markScheduledRun(brandId: string, platform: "instagram" | "tiktok", timezone: string) {
  const today = localNow(timezone).date
  await prisma.postTrackerAddon
    .update({
      where: { brand_id: brandId },
      data: platform === "instagram" ? { ig_last_scheduled_date: today } : { tiktok_last_scheduled_date: today },
    })
    .catch(() => {})
}
