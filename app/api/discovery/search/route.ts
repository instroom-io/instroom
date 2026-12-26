import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { checkActivity, POSTS_FRESH_MS, SEARCH_STATS_FRESH_MS, instroomUnavailable, metaUnavailable, statsFresh } from "@/lib/discovery-activity.mjs"

const countries: Record<string, string[]> = {
  us: ["USA", "US", "United State", "United States"], gb: ["UK", "GB", "United Kingdom"],
  nl: ["Netherlands"], ca: ["Canada"], fr: ["France"], au: ["Australia"],
  de: ["Germany"], be: ["Belgium"],
}

// "USA", "US" and "United States" all show as United States with the us flag.
function place(location: string | null) {
  const code = Object.keys(countries).find(k => countries[k].some(v => v.toLowerCase() === location?.trim().toLowerCase()))
  return code ? { country: code, countryName: countries[code].at(-1)! } : { country: location || "", countryName: location || "" }
}

// Words of 2+ letters or digits use the ngram full-text index (handle, niche, location) as a phrase,
// so "trav" still finds "travel". Full-text skips "." and "_", so anything else falls back to LIKE.
function keywordFilter(query: string): Prisma.InfluencerWhereInput {
  if (/^[\p{L}\p{N} ]{2,}$/u.test(query)) {
    const phrase = `"${query}"`
    return { handle: { search: phrase }, niche: { search: phrase }, location: { search: phrase } }
  }
  return { OR: [{ handle: { contains: query } }, { niche: { contains: query } }, { location: { contains: query } }] }
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const f = await req.json().catch(() => null)
  if (!f || typeof f !== "object") return NextResponse.json({ error: "Invalid filters" }, { status: 400 })
  if (f.v) return NextResponse.json({ error: "Verified status is unavailable." }, { status: 400 })
  const rate = f.rate == null || f.rate === "" ? null : Number(f.rate)
  const views = f.views == null || f.views === "" ? null : Number(f.views)
  if ((rate !== null && (!Number.isFinite(rate) || rate < 0)) ||
      (views !== null && (!Number.isSafeInteger(views) || views < 0))) {
    return NextResponse.json({ error: "Enter a nonnegative percentage and whole video views." }, { status: 400 })
  }

  const days = Number(f.days || 0)
  if (![0,7,14,30,60,90].includes(days)) return NextResponse.json({ error: "Invalid post range" }, { status: 400 })
  const now = new Date()
  const min = f.min === "" || f.min == null ? null : Number(f.min)
  const max = f.max === "" || f.max == null ? null : Number(f.max)
  if ((min !== null && (!Number.isSafeInteger(min) || min < 0)) ||
      (max !== null && (!Number.isSafeInteger(max) || max < 0)) ||
      (min !== null && max !== null && min > max)) {
    return NextResponse.json({ error: "Invalid follower range" }, { status: 400 })
  }
  const gender = ["Female", "Male"].includes(f.g) ? f.g : null
  const query = String(f.q || "").trim().replace(/^@/, "").slice(0,100)
  const countryValues = Array.isArray(f.c) ? f.c.flatMap((c: string) => countries[c] || []) : []
  const where: Prisma.InfluencerWhereInput = {
    is_draft: false, is_suspended: false,
    AND: [
      ...(rate === null ? [] : [{ OR: [
        { engagement_rate: { lte: 0 }, discovery_engagement: null },
        { engagement_rate: { gt: 0, gte: rate } },
        { engagement_rate: { lte: 0 }, discovery_engagement: { gte: rate } },
      ] }]),
      ...(!query ? [] : [keywordFilter(query)]),
      ...(views === null ? [] : [{ OR: [
        { avg_views: { lte: 0 }, discovery_views: null },
        { avg_views: { gt: 0, gte: views } },
        { avg_views: { lte: 0 }, discovery_views: { gte: views } },
      ] }]),
    ],
    ...(f.p ? { platform: f.p } : {}),
    ...(gender ? { gender } : {}),
    ...(countryValues.length ? { location: { in: countryValues } } : {}),
    ...(min !== null || max !== null ? { follower_count: { ...(min !== null ? { gte: min } : {}), ...(max !== null ? { lte: max } : {}) } } : {}),
    ...(f.e ? { email: { contains: "@", not: { contains: " " } } } : {}),
  }
  const pageSize = 30
  if (Array.isArray(f.followerIds)) {
    const ids: string[] = f.followerIds
    if (!ids.length || ids.length > 10 || ids.some(id => typeof id !== "string" || !id || id.length > 30))
      return NextResponse.json({ error: "Invalid follower batch" }, { status: 400 })
    const batch = await prisma.influencer.findMany({
      where: { id: { in: ids }, platform: { in: ["Instagram", "TikTok"] }, is_draft: false, is_suspended: false },
      select: { id: true, handle: true, platform: true, stats_checked_at: true },
    })
    await Promise.allSettled(batch.map(row => checkActivity(prisma, row, true)))
    const fresh = await prisma.influencer.findMany({
      where: { id: { in: batch.map(row => row.id) }, stats_checked_at: { gt: new Date(Date.now() - SEARCH_STATS_FRESH_MS) } },
      select: { id: true, follower_count: true, engagement_rate: true, avg_views: true, discovery_engagement: true, discovery_views: true, profile_image_url: true },
    })
    return NextResponse.json({ paused: instroomUnavailable(),
      followers: Object.fromEntries(fresh.map(row => [row.id, row.follower_count])),
      rates: Object.fromEntries(fresh.map(row => [row.id, Number(row.engagement_rate) || Number(row.discovery_engagement)])
        .filter(([, rate]) => Number(rate) > 0)),
      views: Object.fromEntries(fresh.map(row => [row.id, row.avg_views || row.discovery_views]).filter(([, views]) => Number(views) > 0)),
      photos: Object.fromEntries(fresh.filter(row => row.profile_image_url).map(row => [row.id, row.profile_image_url])) })
  }
  const requested = f.page ?? 1
  if (!Number.isSafeInteger(requested) || requested < 1) {
    return NextResponse.json({ error: "Invalid page" }, { status: 400 })
  }
  let needsCheck: string[] = []
  if (days) {
    const cutoff = new Date(now.getTime() - days * 86400000)
    const stale: Prisma.InfluencerWhereInput = { AND: [
      { ...where }, { platform: "Instagram" },
      { OR: [{ last_post_at: null }, { last_post_at: { lt: cutoff } }] },
      { OR: [{ posts_checked_at: null }, { posts_checked_at: { lt: new Date(now.getTime() - POSTS_FRESH_MS) } }] },
    ] }
    if (Array.isArray(f.checkIds)) {
      if (!f.checkIds.length || f.checkIds.length > 10 || f.checkIds.some((id: unknown) => typeof id !== "string"))
        return NextResponse.json({ error: "Invalid post batch" }, { status: 400 })
      const batch = await prisma.influencer.findMany({
        where: { ...stale, id: { in: f.checkIds } },
        select: { id: true, handle: true, posts_checked_at: true },
      })
      await Promise.allSettled(batch.map(row => checkActivity(prisma, row)))
      return NextResponse.json({ paused: metaUnavailable() })
    }
    const candidates = await prisma.influencer.findMany({
      where: stale, select: { id: true }, take: pageSize,
      orderBy: [{ follower_count: "desc" }, { id: "asc" }],
    })
    needsCheck = candidates.map(row => row.id)
    where.last_post_at = { gte: cutoff, lte: now }
  }
  // Followers decide who is in range: refresh matching creators not checked in 3 days (biggest first) before counting,
  // so the total shown doesn't shrink once the page's numbers update. Lookups are paid, so at most one page's worth.
  // shortcut: at most 30 creators and ~8s per search; creators beyond page 1 or slow to answer can still shift the total.
  const refreshStarted = Date.now()
  const tried: string[] = []
  while (tried.length < pageSize && Date.now() - refreshStarted < 8000 && !instroomUnavailable()) {
    const stale = await prisma.influencer.findMany({
      where: { AND: [where, { platform: { in: ["Instagram", "TikTok"] }, id: { notIn: tried },
        OR: [{ stats_checked_at: null }, { stats_checked_at: { lt: new Date(Date.now() - SEARCH_STATS_FRESH_MS) } }] }] },
      orderBy: [{ follower_count: "desc" }, { id: "asc" }], take: pageSize - tried.length,
      select: { id: true, handle: true, platform: true, stats_checked_at: true },
    })
    if (!stale.length) break
    tried.push(...stale.map(row => row.id))
    // Slow lookups keep running and save after the deadline; the page then updates those rows in place.
    const left = 8000 - (Date.now() - refreshStarted)
    await Promise.race([Promise.allSettled(stale.map(row => checkActivity(prisma, row, true))),
      new Promise(resolve => setTimeout(resolve, Math.max(0, left)))])
  }
  // Count and page run together (each is a round trip to the remote database); a page past the end is fetched again.
  const pageOf = (n: number) => prisma.influencer.findMany({
    where, take: pageSize, skip: (n - 1) * pageSize,
    orderBy: [{ follower_count: "desc" }, { id: "asc" }],
  })
  const [total, firstTry] = await Promise.all([prisma.influencer.count({ where }), pageOf(requested)])
  const page = Math.min(requested, Math.max(1, Math.ceil(total / pageSize)))
  const found = page === requested ? firstTry : await pageOf(page)
  const memberships = typeof f.brandId === "string" && f.brandId
    ? await prisma.brandInfluencer.findMany({
        where: {
          brand_id: f.brandId, influencer_id: { in: found.map(c => c.id) },
          brand: { OR: [{ owner_id: session.user.id }, { members: { some: { user_id: session.user.id } } }] },
        },
        select: { influencer_id: true },
      })
    : []
  const linked = new Set(memberships.map(row => row.influencer_id))
  const creators = found.map(c => ({
    needsFollowers: ["instagram", "tiktok"].includes(c.platform.toLowerCase()) && !statsFresh(c),
    inList: linked.has(c.id),
    id: c.id, name: c.full_name || c.handle, handle: c.handle, platform: c.platform,
    avatarUrl: c.profile_image_url || "", url: c.social_link,
    ...place(c.location),
    followers: c.follower_count,
    engagementRate: Number(c.engagement_rate) > 0 ? Number(c.engagement_rate) : c.discovery_engagement == null ? null : Number(c.discovery_engagement),
    avgViews: c.avg_views > 0 ? c.avg_views : c.discovery_views,
    engagementPosts: Number(c.engagement_rate) > 0 ? null : c.engagement_posts,
    viewedVideos: c.avg_views > 0 ? null : c.viewed_videos,
    email: c.email?.includes("@") && !c.email.includes(" ") ? c.email : null, verified: false, tags: c.niche || "",
    bio: c.bio || "", lastPostAt: c.last_post_at, lastPostUrl: c.last_post_url, postsCheckedAt: c.posts_checked_at,
  }))
  return NextResponse.json({ creators, total, page, pageSize, needsCheck, paused: !!days && metaUnavailable(), totalShown: creators.length })
}
