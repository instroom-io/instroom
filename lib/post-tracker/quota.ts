import "server-only"

// ─── Temporary testing quota ─────────────────────────────────────────────────
// Per-brand, per-day caps on Scrape Creators usage and imported posts while
// the feature is in testing. Everything that spends quota goes through here.
//
// API usage is counted in provider CREDITS ("units" in the code). Since
// 2026-11-18 the provider is Scrape Creators, which bills 1 credit per request,
// so every estimate below is 1. Callers still reserve before each request
// (consumeApiQuota) and settle against the `credits_charged` the response
// reports (settleApiQuota). The stored column is still called `api_requests`.
//
// TO REMOVE THE TESTING LIMITS: replace the two constants below with values
// resolved from the brand's plan/add-on entitlement.
//
// Both can be overridden per deployment, without a code change:
//   POST_TRACKER_DAILY_API_LIMIT=300   (credits per brand per day; default 200)
//   POST_TRACKER_DAILY_POST_LIMIT=100  (imported posts per brand per day; default 20)

import { prisma } from "@/lib/prisma"

function limitFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name])
  return Number.isInteger(value) && value > 0 ? value : fallback
}

/** Scrape Creators credits per brand per day. */
export const DAILY_API_REQUEST_LIMIT = limitFromEnv("POST_TRACKER_DAILY_API_LIMIT", 200)
export const DAILY_POST_IMPORT_LIMIT = limitFromEnv("POST_TRACKER_DAILY_POST_LIMIT", 20)

/**
 * Credits reserved before each request: Scrape Creators bills 1 per request
 * (docs.scrapecreators.com, checked 2026-11-18). Kept per endpoint so a price
 * change is a one-line edit.
 */
export const ESTIMATED_UNITS = {
  /** /v1/instagram/profile (handle → user id, for tagged posts). */
  instagramUserInfo: 1,
  /** /v2/instagram/user/posts — 12 posts per request. */
  instagramUserPosts: 1,
  /** /v1/instagram/user/tagged-posts — 10 posts per request. */
  instagramTaggedPosts: 1,
  /** /v1/instagram/post. */
  instagramPostDetails: 1,
  /** /v3/tiktok/profile/videos — ~10 videos per request. */
  tiktokUserPosts: 1,
  /** /v1/tiktok/search/keyword — ~30 videos per request. */
  tiktokKeywordSearch: 1,
  /** /v1/instagram/search/hashtag or /v2/instagram/reels/search. */
  instagramSearch: 1,
  /** /v2/tiktok/video. */
  tiktokPostInfo: 1,
} as const

export type QuotaSnapshot = {
  /** Provider credits used today (column `api_requests`). */
  apiRequests: number
  /** Daily unit limit. */
  apiLimit: number
  postsImported: number
  postLimit: number
  apiExhausted: boolean
  postsExhausted: boolean
  /** True when neither counter has room left — the UI's "limit reached" state. */
  exhausted: boolean
  /** UTC midnight tomorrow: when both counters reset. */
  resetsAt: Date
}

/** UTC midnight of today. Rows are keyed by this so "per day" is unambiguous
 *  across server timezones and deploy regions. */
function today(): Date {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

function tomorrow(): Date {
  const d = today()
  d.setUTCDate(d.getUTCDate() + 1)
  return d
}

function snapshot(apiRequests: number, postsImported: number): QuotaSnapshot {
  const apiExhausted = apiRequests >= DAILY_API_REQUEST_LIMIT
  const postsExhausted = postsImported >= DAILY_POST_IMPORT_LIMIT
  return {
    apiRequests,
    apiLimit: DAILY_API_REQUEST_LIMIT,
    postsImported,
    postLimit: DAILY_POST_IMPORT_LIMIT,
    apiExhausted,
    postsExhausted,
    exhausted: apiExhausted && postsExhausted,
    resetsAt: tomorrow(),
  }
}

export async function getQuota(brandId: string): Promise<QuotaSnapshot> {
  const row = await prisma.postTrackerUsage.findUnique({
    where: { brand_id_usage_date: { brand_id: brandId, usage_date: today() } },
  })
  return snapshot(row?.api_requests ?? 0, row?.posts_imported ?? 0)
}

/**
 * Reserve `count` units before a request. Returns null when that would pass
 * the cap, which callers must treat as "stop", not "retry".
 *
 * The increment is a single atomic upsert so two concurrent monitor passes
 * cannot both read 19 and both proceed.
 */
export async function consumeApiQuota(brandId: string, count = 1): Promise<QuotaSnapshot | null> {
  const current = await getQuota(brandId)
  if (current.apiRequests + count > DAILY_API_REQUEST_LIMIT) return null

  const row = await prisma.postTrackerUsage.upsert({
    where: { brand_id_usage_date: { brand_id: brandId, usage_date: today() } },
    create: { brand_id: brandId, usage_date: today(), api_requests: count, posts_imported: 0 },
    update: { api_requests: { increment: count } },
  })
  return snapshot(row.api_requests, row.posts_imported)
}

/**
 * Settle a reservation against what the provider actually billed: the
 * difference is charged, or given back when the call cost less (a cached
 * lookup, a short feed). This is recorded even past the cap — the units were
 * spent. Without a reported charge the estimate stands; a call that
 * never reached the provider (apiCalls 0) costs nothing.
 * Returns the units the call cost.
 */
export async function settleApiQuota(
  brandId: string,
  reserved: number,
  res: { apiCalls: number; units?: number }
): Promise<number> {
  const actual = res.units ?? (res.apiCalls === 0 ? 0 : reserved)
  const delta = actual - reserved
  if (delta !== 0) {
    await prisma.postTrackerUsage.upsert({
      where: { brand_id_usage_date: { brand_id: brandId, usage_date: today() } },
      create: { brand_id: brandId, usage_date: today(), api_requests: Math.max(0, delta), posts_imported: 0 },
      update: { api_requests: { increment: delta } },
    })
  }
  return actual
}

/** Record post imports. Returns the updated snapshot. */
export async function consumePostQuota(brandId: string, count = 1): Promise<QuotaSnapshot> {
  const row = await prisma.postTrackerUsage.upsert({
    where: { brand_id_usage_date: { brand_id: brandId, usage_date: today() } },
    create: { brand_id: brandId, usage_date: today(), api_requests: 0, posts_imported: count },
    update: { posts_imported: { increment: count } },
  })
  return snapshot(row.api_requests, row.posts_imported)
}

/** How many more posts may be imported today. */
export function remainingPostImports(q: QuotaSnapshot): number {
  return Math.max(0, q.postLimit - q.postsImported)
}

/** How many more provider credits may be spent today. */
export function remainingApiRequests(q: QuotaSnapshot): number {
  return Math.max(0, q.apiLimit - q.apiRequests)
}
