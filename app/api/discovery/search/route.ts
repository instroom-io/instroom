import { after, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { databaseCapacityResponse, isDatabaseCapacityError } from "@/lib/db-capacity"
import { prisma, withDbRetry } from "@/lib/prisma"
import { finishing, instroomUnavailable, metaUnavailable, photoJob, startRefresh } from "@/lib/discovery-activity.mjs"
import { ALWAYS_WAIT, EDGE_LOOKUPS, POSTS_FRESH_MS, SOONEST_MS, STATS_FRESH_MS, statsFresh } from "@/lib/discovery-config.mjs"
import { visible } from "@/lib/creator-health.mjs"
import { nichePhrases, resolveNiche } from "@/lib/niches.mjs"
import { shared } from "@/lib/discovery-cache.mjs"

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
// `phrases` are the query itself, or all labels of the niche it stands for: any of them matches.
function keywordFilter(query: string, phrases = [query]): Prisma.InfluencerWhereInput {
  if (/^[\p{L}\p{N} ]{2,}$/u.test(query)) {
    const phrase = phrases.map(text => `"${text}"`).join(" ")
    return { handle: { search: phrase }, niche: { search: phrase }, location: { search: phrase } }
  }
  return { OR: [{ handle: { contains: query } }, { niche: { contains: query } }, { location: { contains: query } }] }
}

// Only what the results table and profile drawer show, plus stats_checked_at for needsFollowers.
const creatorFields = {
  id: true, handle: true, full_name: true, platform: true, profile_image_url: true, social_link: true, location: true,
  follower_count: true, engagement_rate: true, discovery_engagement: true, avg_views: true, discovery_views: true,
  engagement_posts: true, viewed_videos: true, email: true, niche: true, bio: true,
  last_post_at: true, last_post_url: true, posts_checked_at: true, stats_checked_at: true,
} satisfies Prisma.InfluencerSelect

export async function POST(req: Request) {
  try {
    return await search(req)
  } catch (error) {
    if (isDatabaseCapacityError(error)) return databaseCapacityResponse()
    throw error
  }
}

async function search(req: Request) {
  const started = Date.now()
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
  const typed = String(f.q || "").trim()
  // "Cooking Enthusiasts" searches for its niche, Cooking. With an @ someone is after a username, so it is searched as typed.
  const niche = typed.startsWith("@") ? null : resolveNiche(typed)
  const query = niche?.name ?? typed.replace(/^@/, "").slice(0,100)
  const countryValues = Array.isArray(f.c) ? f.c.flatMap((c: string) => countries[c] || []) : []
  const where: Prisma.InfluencerWhereInput = {
    is_draft: false, is_suspended: false,
    AND: [
      visible(),
      ...(rate === null ? [] : [{ OR: [
        { engagement_rate: { lte: 0 }, discovery_engagement: null },
        { engagement_rate: { gt: 0, gte: rate } },
        { engagement_rate: { lte: 0 }, discovery_engagement: { gte: rate } },
      ] }]),
      ...(!query ? [] : [keywordFilter(query, niche ? nichePhrases(niche) : [query])]),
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
      select: { id: true, handle: true, platform: true, stats_checked_at: true, profile_image_url: true },
    })
    // The results are already on screen here, so new photos may take a little longer.
    after(finishing)
    await Promise.allSettled(startRefresh(prisma, batch, true, SOONEST_MS))
    await Promise.race([Promise.all(batch.map(row => photoJob(row.id))), new Promise(resolve => setTimeout(resolve, 8000))])
    const fresh = await prisma.influencer.findMany({
      where: { id: { in: batch.map(row => row.id) }, stats_checked_at: { gt: new Date(Date.now() - STATS_FRESH_MS) } },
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
  // Identical searches running at the same moment share their creator reads. Keyed on the filters: where holds the current time.
  const key = JSON.stringify([f.p || "", niche?.id ?? null, query, [...countryValues].sort(), gender, min, max, rate, views, !!f.e, days])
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
        select: { id: true, handle: true, posts_checked_at: true, profile_image_url: true },
      })
      after(finishing)
      await Promise.allSettled(startRefresh(prisma, batch))
      return NextResponse.json({ paused: metaUnavailable() })
    }
    const candidates = await shared("posts:" + key, () => withDbRetry(() => prisma.influencer.findMany({
      where: stale, select: { id: true }, take: pageSize,
      orderBy: [{ follower_count: "desc" }, { id: "asc" }],
    })))
    needsCheck = candidates.map(row => row.id)
    where.last_post_at = { gte: cutoff, lte: now }
    // Confirmed matches are answered at once and the page checks these behind them. With none yet, it checks first and then
    // searches again, so there is nothing to build now.
    if (f.checkFirst && needsCheck.length && !metaUnavailable() &&
      !await withDbRetry(() => prisma.influencer.findFirst({ where, select: { id: true } }))) return NextResponse.json({ needsCheck, paused: false })
  }
  const pageOf = (n: number) => shared("page:" + n + key, () => withDbRetry(() => prisma.influencer.findMany({
    where, take: pageSize, skip: (n - 1) * pageSize,
    orderBy: [{ follower_count: "desc" }, { id: "asc" }], select: creatorFields,
  })))
  const count = () => shared("count:" + key, () => withDbRetry(() => prisma.influencer.count({ where })))
  // The saved numbers that decide whether this creator matches, next to the searched limit.
  type Row = Awaited<ReturnType<typeof pageOf>>[number]
  const limits = (c: Row): [number, number][] => [
    ...[min, max].flatMap((limit): [number, number][] => limit === null ? [] : [[c.follower_count, limit]]),
    ...(rate === null ? [] : [[Number(c.engagement_rate) || Number(c.discovery_engagement), rate] as [number, number]]),
    ...(views === null ? [] : [[c.avg_views || Number(c.discovery_views), views] as [number, number]]),
  ]
  const isDue = (c: Row) => ["instagram", "tiktok"].includes(c.platform.toLowerCase()) && !statsFresh(c, limits(c))
  // With a followers, engagement or views filter, old numbers decide who matches: check this page's creators first, then read it
  // again, so the ones that no longer fit are replaced and the total doesn't shrink once the page's numbers update.
  // Other searches can't gain or lose anyone, so they answer at once and the page updates its rows in place.
  // shortcut: ~8s, one page of (paid) lookups and one round of replacements per search; the page updates or drops the rows still due.
  const refreshStarted = Date.now()
  const tried = new Set<string>()
  let rows: Row[] | null = null
  let total: number | null = null
  if (ALWAYS_WAIT || min !== null || max !== null || rate !== null || views !== null) {
    for (let round = 0; rows === null; round++) {
      // After a first check the numbers usually hold, so the page and the total are read together.
      ;[rows, total] = await Promise.all([pageOf(requested), tried.size ? count() : null])
      const due = rows.filter(c => isDue(c) && !tried.has(c.id)).slice(0, pageSize - tried.size)
      const left = 8000 - (Date.now() - refreshStarted)
      if (!due.length || round === 2 || left <= 0 || instroomUnavailable()) break
      due.forEach(c => tried.add(c.id))
      // after() keeps the Vercel instance alive until slow lookups have saved.
      const running = Promise.allSettled(startRefresh(prisma, due, true, SOONEST_MS))
      after(() => running.then(finishing))
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([running, new Promise(resolve => { timer = setTimeout(resolve, left) })])
      clearTimeout(timer)
      rows = total = null
    }
  }
  const readStarted = Date.now()
  const [totalNow, firstTry] = await Promise.all([total ?? count(), rows ?? pageOf(requested)])
  total = totalNow
  const page = Math.min(requested, Math.max(1, Math.ceil(total / pageSize)))
  const found = page === requested ? firstTry : await pageOf(page)
  // Creators saved just outside the range may belong in it by now: Meta (free) checks a few after the answer is sent, for later searches.
  if (EDGE_LOOKUPS && page === 1 && (!f.p || f.p === "Instagram") && (min !== null || max !== null) && !metaUnavailable()) after(async () => {
    const edge = await prisma.influencer.findMany({
      where: { AND: [{ ...where, follower_count: undefined, platform: "Instagram" },
        { OR: [...(min ? [{ follower_count: { gte: Math.floor(min * 0.8), lt: min } }] : []), ...(max === null ? [] : [{ follower_count: { gt: max, lte: Math.ceil(max * 1.2) } }])] },
        { OR: [{ posts_checked_at: null }, { posts_checked_at: { lt: new Date(Date.now() - POSTS_FRESH_MS) } }] }] },
      orderBy: { posts_checked_at: "asc" }, take: EDGE_LOOKUPS,
      select: { id: true, handle: true, posts_checked_at: true, profile_image_url: true },
    })
    await Promise.allSettled(startRefresh(prisma, edge))
    await finishing()
  })
  const memberships = typeof f.brandId === "string" && f.brandId
    ? await withDbRetry(() => prisma.brandInfluencer.findMany({
        where: {
          brand_id: f.brandId, influencer_id: { in: found.map(c => c.id) },
          brand: { OR: [{ owner_id: session.user.id }, { members: { some: { user_id: session.user.id } } }] },
        },
        select: { influencer_id: true },
      }))
    : []
  const linked = new Set(memberships.map(row => row.influencer_id))
  const creators = found.map(c => ({
    needsFollowers: isDue(c),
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
  // Slow searches only, and never the search text or anyone's data.
  const ms = Date.now() - started
  if (ms > 2000) console.warn("[discovery] slow search", JSON.stringify({ ms, refreshMs: readStarted - refreshStarted,
    readMs: Date.now() - readStarted, lookups: tried.size, keyword: !!query, days, page, returned: creators.length }))
  return NextResponse.json({ creators, total, page, pageSize, needsCheck, paused: !!days && metaUnavailable(), totalShown: creators.length })
}
