// POST /api/extension/influencers — the Chrome extension's "Add to list".
//
// Body: { brandId, handle, platform, ...profile stats from the extension }.
//
// Checks, in order (each a 4xx with a `code` the extension shows):
//   401 extension_unauthorized  token missing/revoked/expired
//   400 invalid_profile         not an Instagram/TikTok handle
//   403 no_access / workspace_inactive / no_permission / upgrade_required
//       — see getExtensionWorkspaceAccess: member + role + PAID workspace
//   403 limit_reached           the workspace's plan influencer limit
//
// Then the same add as the app's own Add Influencer
// (lib/influencers/add-to-workspace), with fresh stats written to the shared
// Influencer row. Already on the list → 200 already_in_list (stats still
// refreshed; the list entry itself is untouched).

import { NextRequest, NextResponse } from "next/server"
import { getExtensionUser, extensionUnauthorized, getExtensionWorkspaceAccess } from "@/lib/extension-auth"
import { parseExtensionIdentity, findListEntry, influencerListPath } from "@/lib/extension-influencers"
import { findOrCreateInfluencer, linkInfluencerToBrand } from "@/lib/influencers/add-to-workspace"
import { canAddInfluencer } from "@/lib/subscription-limits"
import { isDatabaseCapacityError, databaseCapacityResponse } from "@/lib/db-capacity"

/** Trimmed string up to `max` chars, or null. */
function str(v: unknown, max: number): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null
}

/** Only http(s) URLs are accepted for links and avatars. */
function url(v: unknown): string | null {
  const s = str(v, 2000)
  if (!s) return null
  try {
    const u = new URL(s)
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null
  } catch {
    return null
  }
}

function email(v: unknown): string | null {
  const s = str(v, 255)
  return s && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null
}

function socialLink(handle: string, platform: string) {
  return platform === "tiktok"
    ? `https://www.tiktok.com/@${handle}`
    : `https://www.instagram.com/${handle}/`
}

export async function POST(req: NextRequest) {
  try {
    const user = await getExtensionUser(req)
    if (!user) return extensionUnauthorized()

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request.", code: "invalid_request" }, { status: 400 })
    }

    const identity = parseExtensionIdentity(body.handle, body.platform)
    if (!identity) {
      return NextResponse.json({ error: "A valid Instagram or TikTok handle is required.", code: "invalid_profile" }, { status: 400 })
    }
    const { handle, platform } = identity
    const brandId = typeof body.brandId === "string" ? body.brandId : ""

    const access = await getExtensionWorkspaceAccess(user.id, brandId)
    if (!access.ok) {
      return NextResponse.json({ error: access.error, code: access.code }, { status: access.status })
    }

    const profile = {
      handle,
      platform,
      full_name: str(body.full_name, 255),
      email: email(body.email),
      location: str(body.location, 255),
      bio: str(body.bio, 2000),
      profile_image_url: url(body.profile_image_url),
      social_link: socialLink(handle, platform),
      follower_count: body.follower_count,
      engagement_rate: body.engagement_rate,
      avg_likes: body.avg_likes,
      avg_comments: body.avg_comments,
      avg_views: body.avg_views,
    }

    const existing = await findListEntry(brandId, handle, platform)
    if (existing) {
      // Fresh numbers still help every workspace that has this influencer.
      await findOrCreateInfluencer(profile, { refreshStats: true })
      return NextResponse.json({
        status: "already_in_list",
        workspace: { id: brandId, name: access.brandName },
        entry: existing,
        list_path: influencerListPath(brandId),
      })
    }

    const limit = await canAddInfluencer(user.id, brandId)
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error: limit.message || "This workspace has reached its influencer limit.",
          code: "limit_reached",
          current: limit.current,
          max: limit.max,
        },
        { status: 403 }
      )
    }

    const { influencer, isNew } = await findOrCreateInfluencer(profile, { refreshStats: true })
    const link = await linkInfluencerToBrand({
      brandId,
      influencerId: influencer.id,
      userId: user.id,
      method: "chrome_extension",
      handle,
      platform,
      isNewGlobal: isNew,
    })

    return NextResponse.json(
      {
        status: link.created ? "added" : "already_in_list",
        workspace: { id: brandId, name: access.brandName },
        influencer: { id: influencer.id, handle: influencer.handle, platform: influencer.platform },
        brand_influencer_id: link.brandInfluencerId,
        list_path: influencerListPath(brandId),
      },
      { status: link.created ? 201 : 200 }
    )
  } catch (error) {
    const e = error as { code?: string; message?: string }
    console.error("POST /api/extension/influencers:", e?.code, e?.message)
    if (e?.code === "P2024" || e?.code === "P2028" || isDatabaseCapacityError(e?.message ?? "")) {
      return databaseCapacityResponse()
    }
    return NextResponse.json({ error: "Couldn't add this influencer. Please try again." }, { status: 500 })
  }
}
