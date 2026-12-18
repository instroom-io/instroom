// Background refresh for Discovery so searches read saved data instead of waiting on APIs:
// latest posts from Meta (Instagram) and followers, engagement, views and photo from the Instroom API.
// Oldest or never-checked creators go first; stops early when Meta or the Instroom API pauses.
// Run: node --env-file=.env --env-file=.env.local scripts/refresh-discovery-stale.mjs [limit]   (default 200 per kind)
import { PrismaClient } from "@prisma/client"
import { checkActivity, FRESH_MS, instroomUnavailable, metaUnavailable } from "../lib/discovery-activity.mjs"

const limit = Math.min(Number(process.argv[2]) || 200, 2000)
const db = new PrismaClient()
const cutoff = new Date(Date.now() - FRESH_MS)
const live = { is_draft: false, is_suspended: false }

async function run(rows, followersOnly, paused) {
  let done = 0
  const worker = async () => {
    while (rows.length && !paused()) {
      await checkActivity(db, rows.shift(), followersOnly).catch(() => {})
      if (++done % 25 === 0) console.log({ [followersOnly ? "stats" : "posts"]: done })
    }
  }
  await Promise.all([worker(), worker(), worker()])
  return done
}

try {
  const posts = await db.influencer.findMany({
    where: { ...live, platform: "Instagram", OR: [{ posts_checked_at: null }, { posts_checked_at: { lt: cutoff } }] },
    orderBy: { posts_checked_at: "asc" }, take: limit, select: { id: true, handle: true, posts_checked_at: true },
  })
  const stats = await db.influencer.findMany({
    where: { ...live, platform: { in: ["Instagram", "TikTok"] }, OR: [{ stats_checked_at: null }, { stats_checked_at: { lt: cutoff } }] },
    orderBy: { stats_checked_at: "asc" }, take: limit, select: { id: true, handle: true, platform: true, stats_checked_at: true },
  })
  const queued = { posts: posts.length, stats: stats.length }
  const [postsDone, statsDone] = await Promise.all([run(posts, false, metaUnavailable), run(stats, true, instroomUnavailable)])
  console.log({ queued, postsChecked: postsDone, statsChecked: statsDone, metaPaused: metaUnavailable(), instroomPaused: instroomUnavailable() })
} finally {
  await db.$disconnect()
}
