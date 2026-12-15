import { NextRequest, NextResponse } from "next/server"
import { randomUUID } from "crypto"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { checkBrandAccess } from "@/lib/brand-access"
import { prisma } from "@/lib/prisma"
import { getAddonStatus } from "@/lib/post-tracker/addon"
import { getQuota } from "@/lib/post-tracker/quota"
import { isScrapeCreatorsConfigured } from "@/lib/scrapecreators"
import {
  runMonitoringPass,
  acquireMonitoringLock,
  releaseMonitoringLock,
} from "@/lib/post-tracker/monitor"

// POST /api/post-tracker/detection/run
// Body: { brandId, biId? } — with biId, only that influencer is checked, on its
// own platform (Instagram or TikTok).
//
// Runs a detection pass for one workspace, on demand.
//
// Why this exists: the scheduled job is a Vercel Cron (vercel.json), which only
// fires on a deployment — it never runs against a local dev server. Without a
// manual trigger, detection appears permanently idle in development and there
// is no way to tell "the poller never ran" from "the provider found nothing".
//
// Same guards as the cron path (add-on, quota, lock), but authenticated by user
// session and scoped to a single brand, so it cannot be used to spend another
// workspace's quota.
export const dynamic = "force-dynamic"
export const maxDuration = 300

const LOG = "[post-detection/run]"

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { brandId, biId } = await req.json()
    if (!brandId) {
      return NextResponse.json({ error: "brandId is required" }, { status: 400 })
    }

    const brand = await checkBrandAccess(brandId, session.user.id)
    if (!brand) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    // From an influencer's profile: check only that influencer, on their own
    // platform. Scoped by brand so another brand's row can't be polled.
    let scope: { platform: string; handle: string } | null = null
    if (biId) {
      const row = await prisma.brandInfluencer.findFirst({
        where: { id: String(biId), brand_id: brandId },
        select: { influencer: { select: { handle: true, platform: true } } },
      })
      if (!row?.influencer) {
        return NextResponse.json({ error: "Influencer not found for this workspace" }, { status: 404 })
      }
      scope = {
        platform: (row.influencer.platform ?? "").trim().toLowerCase(),
        handle: (row.influencer.handle ?? "").replace(/^@/, "").trim(),
      }
      if (scope.platform !== "instagram" && scope.platform !== "tiktok") {
        return NextResponse.json(
          { error: `Post detection supports Instagram and TikTok; this influencer is on "${scope.platform || "unknown"}".` },
          { status: 400 }
        )
      }
    }

    const addon = await getAddonStatus(brandId)
    if (!addon.active) {
      return NextResponse.json(
        { error: "The Post Tracker Add-on is required.", addonRequired: true },
        { status: 402 }
      )
    }
    if (!addon.detectionEnabled) {
      return NextResponse.json(
        { error: "Automatic Post Detection is switched off for this workspace. Turn it on to run a check." },
        { status: 409 }
      )
    }

    // Reported rather than silently no-op'd: this is the exact misconfiguration
    // that makes detection look broken.
    if (!isScrapeCreatorsConfigured()) {
      console.error(`${LOG} Scrape Creators key missing — set SCRAPECREATORS_API_KEY`)
      return NextResponse.json(
        {
          error: "The Scrape Creators API key is not configured on the server.",
          configurationError: true,
        },
        { status: 503 }
      )
    }

    const quota = await getQuota(brandId)
    if (quota.apiExhausted) {
      return NextResponse.json(
        { error: "Daily testing limit reached. Monitoring resumes after the quota resets.", quotaExhausted: true, quota },
        { status: 429 }
      )
    }

    const holder = randomUUID()
    if (!(await acquireMonitoringLock(holder))) {
      return NextResponse.json({ skipped: true, reason: "A detection pass is already running." })
    }

    try {
      // force: bypass the 5-minute poll interval — a manual "check now" that
      // silently did nothing would defeat the point of the button.
      const summary = await runMonitoringPass({
        brandId,
        force: true,
        ...(biId ? { brandInfluencerId: String(biId) } : {}),
      })
      const after = await getQuota(brandId)
      return NextResponse.json({
        ok: true,
        summary,
        quota: after,
        scope,
        // Provider credits this check spent (the counter is in credits).
        unitsUsed: Math.max(0, after.apiRequests - quota.apiRequests),
      })
    } finally {
      await releaseMonitoringLock(holder)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error"
    console.error(`${LOG} failed: ${message}`, error)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
