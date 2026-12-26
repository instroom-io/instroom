import crypto from "crypto"
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { refreshStale } from "@/lib/discovery-refresh-job.mjs"

// Keeps Discovery's saved creator data current so searches wait on APIs less. Same scheduler as the other jobs
// (InterServer DirectAdmin → Cron Jobs), e.g. every 15 minutes:
//   */15 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" "$CRON_URL/api/cron/discovery-refresh" >/dev/null 2>&1
// Overlapping runs skip. ?posts= and ?stats= set how many creators one run may check (most 500 each).
// Stats are paid lookups: start small, and stop scripts/refresh-discovery-stale.mjs if it is scheduled too.

export const dynamic = "force-dynamic"
export const maxDuration = 300

function isAuthorized(req: NextRequest) {
  const expected = Buffer.from("Bearer " + process.env.CRON_SECRET)
  const provided = Buffer.from(req.headers.get("authorization") ?? "")
  return !!process.env.CRON_SECRET && provided.length === expected.length && crypto.timingSafeEqual(provided, expected)
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const size = (name: string, fallback: number) => {
    const value = Number(req.nextUrl.searchParams.get(name) ?? fallback)
    return Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 500) : fallback
  }
  const summary = await refreshStale(prisma, { posts: size("posts", 100), stats: size("stats", 20) })
  return NextResponse.json(summary ? { ok: true, ...summary } : { skipped: true, reason: "another run is going" })
}
