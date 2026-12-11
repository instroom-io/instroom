// GET /api/extension/influencers/status?brandId=&handle=&platform=
//
// Called by the Chrome extension after "Analyze": is this profile already on
// the chosen workspace's list, and may this user add it? Lets the sidebar show
// "Already in <workspace>, added by X" or the right button before any click.
// Read-only; requires membership of the workspace, not a paid plan.

import { NextRequest, NextResponse } from "next/server"
import { getExtensionUser, extensionUnauthorized, getExtensionWorkspaceAccess } from "@/lib/extension-auth"
import { parseExtensionIdentity, findListEntry, influencerListPath } from "@/lib/extension-influencers"
import { isDatabaseCapacityError, databaseCapacityResponse } from "@/lib/db-capacity"

export async function GET(req: NextRequest) {
  try {
    const user = await getExtensionUser(req)
    if (!user) return extensionUnauthorized()

    const { searchParams } = new URL(req.url)
    const brandId = searchParams.get("brandId") || ""
    const identity = parseExtensionIdentity(searchParams.get("handle"), searchParams.get("platform"))
    if (!identity) {
      return NextResponse.json({ error: "A valid Instagram or TikTok handle is required.", code: "invalid_profile" }, { status: 400 })
    }

    const access = await getExtensionWorkspaceAccess(user.id, brandId)
    // Not a member (or the workspace is gone/inactive): nothing to report.
    if (!access.ok && (access.code === "no_access" || access.code === "workspace_inactive")) {
      return NextResponse.json({ error: access.error, code: access.code }, { status: access.status })
    }

    const entry = await findListEntry(brandId, identity.handle, identity.platform)

    return NextResponse.json(
      {
        handle: identity.handle,
        platform: identity.platform,
        in_list: !!entry,
        entry,
        list_path: influencerListPath(brandId),
        can_add: access.ok,
        blocked: access.ok ? null : { code: access.code, error: access.error },
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("GET /api/extension/influencers/status:", message)
    if (isDatabaseCapacityError(message)) return databaseCapacityResponse()
    return NextResponse.json({ error: "Couldn't check this profile. Please try again." }, { status: 500 })
  }
}
