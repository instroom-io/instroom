import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { appUrl } from "@/lib/app-url"
import { createConnectToken } from "@/lib/tiktok-connect-link"
import { isTikTokConfigured } from "@/lib/tiktok-display"
import { resolveBrandInfluencer } from "../access"

// POST { brandId, brandInfluencerId } → a link the brand sends to the creator.
// Opening it lets the creator sign in with TikTok and connect their account.
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (!isTikTokConfigured()) {
    return NextResponse.json({ error: "TikTok isn't set up on this server yet" }, { status: 503 })
  }

  const body = await req.json().catch(() => ({}))
  const influencer = await resolveBrandInfluencer(session.user.id, body.brandId ?? null, body.brandInfluencerId ?? null)
  if (!influencer || influencer.is_draft) return NextResponse.json({ error: "Influencer not found" }, { status: 404 })
  if (influencer.platform.toLowerCase() !== "tiktok") {
    return NextResponse.json({ error: "Only TikTok influencers can connect TikTok" }, { status: 400 })
  }

  const { token, expiresAt } = createConnectToken(influencer.id, body.brandId)
  return NextResponse.json({
    url: appUrl(`/connect/tiktok?t=${encodeURIComponent(token)}`, req),
    expiresAt: expiresAt.toISOString(),
  })
}
