// Hourly fill for Discovery: creators missing a photo, engagement rate or avg views (saved as 0) get one Instroom API call,
// which saves followers, engagement, views and photo together. Biggest creators first.
// Creators checked in the last 3 days are skipped, so ones the API has nothing for aren't retried every hour.
// Run: node --env-file=.env --env-file=.env.local scripts/fill-discovery-profiles.mjs [limit]   (default 500)
import { PrismaClient } from "@prisma/client"
import { checkActivity, finishing, instroomUnavailable } from "../lib/discovery-activity.mjs"
import { STATS_FRESH_MS } from "../lib/discovery-config.mjs"

const limit = Math.min(Number(process.argv[2]) || 500, 2000)
const db = new PrismaClient()

try {
  const rows = await db.influencer.findMany({
    where: {
      is_draft: false, is_suspended: false, platform: { in: ["Instagram", "TikTok"] },
      OR: [{ profile_image_url: null }, { profile_image_url: "" }, { engagement_rate: 0 }, { avg_views: 0 }],
      AND: [{ OR: [{ stats_checked_at: null }, { stats_checked_at: { lt: new Date(Date.now() - STATS_FRESH_MS) } }] }],
    },
    orderBy: { follower_count: "desc" }, take: limit,
    select: { id: true, handle: true, platform: true, stats_checked_at: true, profile_image_url: true },
  })
  let done = 0
  const worker = async () => {
    while (rows.length && !instroomUnavailable()) {
      await checkActivity(db, rows.shift(), true).catch(() => {})
      if (++done % 100 === 0) console.log({ checked: done })
    }
  }
  await Promise.all([worker(), worker(), worker()])
  await finishing()
  console.log({ checked: done, instroomPaused: instroomUnavailable(), at: new Date().toISOString() })
} finally {
  await db.$disconnect()
}
