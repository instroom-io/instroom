import "server-only"

import { prisma } from "@/lib/prisma"
import { INSTROOM_PROFILE_ENDPOINTS, PROFILE_LOOKUP_TIMEOUT_MS } from "@/components/table-sheet/constants"

const RETRY_AFTER_MS = 30 * 24 * 60 * 60 * 1000

type Averages = { avgLikes: number; avgComments: number; avgViews: number }

function parseCount(val: unknown): number {
  if (val == null || val === "Not Available") return 0
  const s = String(val).toLowerCase().replace(/,/g, "").trim()
  const n = parseFloat(s)
  if (!Number.isFinite(n)) return 0
  if (s.includes("m")) return Math.round(n * 1_000_000)
  if (s.includes("k")) return Math.round(n * 1_000)
  return Math.round(n)
}

export async function fillMissingAverages(influencerId: string): Promise<Averages | null> {
  const inf = await prisma.influencer.findUnique({
    where: { id: influencerId },
    select: { handle: true, platform: true, avg_likes: true, avg_comments: true, avg_views: true, avg_lookup_at: true, is_draft: true },
  })
  if (!inf || inf.is_draft) return null
  if (inf.avg_likes > 0 || inf.avg_comments > 0 || inf.avg_views > 0) return null
  const endpoint = INSTROOM_PROFILE_ENDPOINTS[inf.platform]
  if (!endpoint || !endpoint("").startsWith("http")) return null

  // Claimed first so concurrent opens spend one credit.
  const retryBefore = new Date(Date.now() - RETRY_AFTER_MS)
  const claimed = await prisma.influencer.updateMany({
    where: { id: influencerId, OR: [{ avg_lookup_at: null }, { avg_lookup_at: { lt: retryBefore } }] },
    data: { avg_lookup_at: new Date() },
  })
  if (claimed.count === 0) return null

  try {
    const res = await fetch(endpoint(inf.handle), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(PROFILE_LOOKUP_TIMEOUT_MS),
    })
    if (!res.ok) return null
    const json = await res.json()
    const d = json?.data || json?.user || json
    const avgs: Averages = {
      avgLikes: parseCount(d?.avg_likes ?? d?.avg_hearts),
      avgComments: parseCount(d?.avg_comments),
      avgViews: parseCount(d?.avg_video_views ?? d?.avg_views),
    }
    if (!avgs.avgLikes && !avgs.avgComments && !avgs.avgViews) return null
    await prisma.influencer.update({
      where: { id: influencerId },
      data: { avg_likes: avgs.avgLikes, avg_comments: avgs.avgComments, avg_views: avgs.avgViews },
    })
    return avgs
  } catch (err) {
    console.error(`[averages] lookup failed for ${inf.platform}/${inf.handle}:`, err)
    return null
  }
}
