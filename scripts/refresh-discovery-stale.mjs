// Background refresh for Discovery, run by hand; /api/cron/discovery-refresh is the scheduled version of the same job.
// Run: node --env-file=.env --env-file=.env.local scripts/refresh-discovery-stale.mjs [limit]   (default 200 per kind, 2000 at most; stats are paid lookups)
import { PrismaClient } from "@prisma/client"
import { refreshStale } from "../lib/discovery-refresh-job.mjs"

const limit = Number(process.argv[2] ?? 200)
if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2000 || process.argv.length > 3) throw new Error("Give one whole number from 1 to 2000.")
const db = new PrismaClient()
try {
  console.log(await refreshStale(db, { posts: limit, stats: limit, ms: 3600000 }) ?? "Another run is going.")
} finally {
  await db.$disconnect()
}
