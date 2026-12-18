// Background refresh for Discovery so searches read saved data instead of waiting on APIs:
// latest posts from Meta (Instagram) and followers, engagement, views and photo from the Instroom API.
// Creators on a brand's list go first, then the rest, oldest first; stops early when Meta or the Instroom API pauses.
// Run: node --env-file=.env --env-file=.env.local scripts/refresh-discovery-stale.mjs [limit]   (default 200 per kind)
import { PrismaClient } from "@prisma/client"
import { checkActivity, POSTS_FRESH_MS, STATS_FRESH_MS, instroomUnavailable, metaUnavailable } from "../lib/discovery-activity.mjs"

const limit = Math.min(Number(process.argv[2]) || 200, 2000)
const db = new PrismaClient()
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

// Priority: creators on a brand's list first, then everyone else; oldest or never checked first in each.
async function stale(kind, platforms, field, select, maxAge) {
  const cutoff = new Date(Date.now() - maxAge)
  const where = { ...live, platform: { in: platforms }, OR: [{ [field]: null }, { [field]: { lt: cutoff } }] }
  const query = extra => db.influencer.findMany({ where: { ...where, ...extra }, orderBy: { [field]: "asc" }, take: limit, select })
  const listed = await query({ brandInfluencers: { some: {} } })
  const rest = listed.length < limit ? await query({ brandInfluencers: { none: {} } }) : []
  console.log({ [kind]: { onBrandLists: listed.length, others: Math.min(rest.length, limit - listed.length) } })
  return [...listed, ...rest].slice(0, limit)
}

try {
  const posts = await stale("posts", ["Instagram"], "posts_checked_at", { id: true, handle: true, posts_checked_at: true }, POSTS_FRESH_MS)
  const stats = await stale("stats", ["Instagram", "TikTok"], "stats_checked_at", { id: true, handle: true, platform: true, stats_checked_at: true }, STATS_FRESH_MS)
  const queued = { posts: posts.length, stats: stats.length }
  const [postsDone, statsDone] = await Promise.all([run(posts, false, metaUnavailable), run(stats, true, instroomUnavailable)])
  console.log({ queued, postsChecked: postsDone, statsChecked: statsDone, metaPaused: metaUnavailable(), instroomPaused: instroomUnavailable() })
} finally {
  await db.$disconnect()
}
