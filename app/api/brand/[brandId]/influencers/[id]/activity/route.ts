import { prisma } from "@/lib/prisma"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { NextRequest, NextResponse } from "next/server"
import { STAGE_MOVE_ACTIONS, STAGE_LOG_WINDOW_MS } from "@/lib/stage-history"

const ACTION_LABELS: Record<string, string> = {
  "influencer.added":            "Added influencer",
  "influencer.removed":          "Removed influencer",
  "influencer.submitted":        "Submitted for approval",
  "influencer.approval_changed": "Changed approval status",
  "influencer.updated":          "Updated influencer info",
  "influencer.identity_changed": "Changed handle / platform",
  "pipeline.stage_changed":      "Moved stage",
  "pipeline.status_changed":     "Moved stage",
  "posttracker.stage_changed":   "Updated post tracker stage",
  "posttracker.auto_no_post":    "No post after 10 days",
  "posttracker.no_post_lost":    "Lost after 90 days",
  "posttracker.deal_changed":    "Changed posts required",
  "posttracker.content_received": "Content received",
  "influencer.collab_type_migrated": "Collaboration type updated",
  "influencer.usage_rights_changed": "Changed usage rights",
  "influencer.affiliate_added":   "Added Affiliate",
  "influencer.usage_rights_removed": "Usage rights removed",
  "influencer.addon_added":       "Added Paid",
  "influencer.usage_rights_period_changed": "Changed usage rights period",
  "outreach.auto_sent":          "Outreach email sent",
  "outreach.auto_followup_sent": "Follow-up email sent",
}

/** The History line; a few actions add what happened to the label. */
function labelFor(action: string, details: Record<string, unknown>): string {
  const base = ACTION_LABELS[action] ?? action
  if (action === "influencer.usage_rights_removed") {
    const n = typeof details.filesTrashed === "number" ? details.filesTrashed : 0
    if (n > 0) return `${base}: ${n} saved file${n === 1 ? "" : "s"} moved to Google Drive trash`
    return `${base}: ${details.driveConnected === false ? "Drive not connected, nothing moved" : "no saved files to move"}`
  }
  return base
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ brandId: string; id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { brandId, id } = await params

    const brand = await prisma.brand.findUnique({ where: { id: brandId } })
    if (!brand) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const isOwner = brand.owner_id === session.user.id
    const isMember = isOwner
      ? true
      : !!(await prisma.brandMember.findFirst({
          where: { brand_id: brandId, user_id: session.user.id },
        }))
    if (!isMember) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 })
    }

    const limitParam = new URL(req.url).searchParams.get("limit")
    const limit = limitParam ? Math.max(1, parseInt(limitParam, 10) || 0) : undefined

    // `id` here is the BrandInfluencer.id — every caller (Influencer List,
    // Pipeline, Post Tracker, Brand Partners) passes it directly, and it's
    // also what activity logs are written against as entity_id.
    const logs = await prisma.activityLog.findMany({
      where: {
        brand_id: brandId,
        entity_type: "brand_influencer",
        entity_id: id,
        // A stage move shows only once it has settled: entries still inside
        // the 10s window may yet be merged or dropped (lib/stage-history).
        NOT: {
          action: { in: [...STAGE_MOVE_ACTIONS] },
          created_at: { gt: new Date(Date.now() - STAGE_LOG_WINDOW_MS) },
        },
      },
      orderBy: { created_at: "desc" },
      ...(limit ? { take: limit } : {}),
      select: {
        id: true,
        action: true,
        details: true,
        created_at: true,
        user_id: true,
      },
    })

    // Fetch users separately — avoids all relation type issues
    const userIds = [...new Set(logs.map((l) => l.user_id))]
    const users = userIds.length
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, image: true, email: true },
        })
      : []
    const userMap = new Map(users.map((u) => [u.id, u]))

    const formatted = logs.map((log) => {
      let details: Record<string, unknown> = {}
      try {
        details = JSON.parse(log.details ?? "{}")
      } catch {}

      // System actions are stored under the brand owner but shown as Instroom.
      if (details.automatic === true) {
        return {
          id: log.id,
          action: log.action,
          label: labelFor(log.action, details),
          details,
          created_at: log.created_at.toISOString(),
          user: {
            id: "system",
            name: typeof details.source === "string" && details.source ? `Automatic: ${details.source}` : "Instroom (automatic)",
            image: null,
            initials: "IN",
          },
        }
      }

      const u = userMap.get(log.user_id)
      const displayName = u?.name ?? u?.email ?? "Unknown user"
      const initials = displayName
        .split(" ")
        .map((w: string) => w[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()

      return {
        id: log.id,
        action: log.action,
        label: labelFor(log.action, details),
        details,
        created_at: log.created_at.toISOString(),
        user: u
          ? {
              id: u.id,
              name: u.name,
              image: u.image,
              initials,
            }
          : null,
      }
    })

    return NextResponse.json({ logs: formatted })
  } catch (err) {
    console.error("GET activity log:", err)
    return NextResponse.json({ error: "Failed to fetch activity" }, { status: 500 })
  }
}