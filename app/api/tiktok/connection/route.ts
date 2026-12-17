import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { decrypt } from "@/lib/crypto"
import { isTikTokConfigured, revokeToken, syncTikTokConnection } from "@/lib/tiktok-display"
import { resolveBrandInfluencer } from "../access"

// ?brandId=&brandInfluencerId=
//   GET    → connection status (never tokens)
//   POST   → sync profile, stats and latest videos from TikTok now
//   DELETE → revoke at TikTok and forget the tokens

async function load(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  const q = req.nextUrl.searchParams
  const influencer = await resolveBrandInfluencer(session.user.id, q.get("brandId"), q.get("brandInfluencerId"))
  if (!influencer) return { error: NextResponse.json({ error: "Influencer not found" }, { status: 404 }) }
  return { influencer }
}

function publicView(conn: {
  username: string | null
  display_name: string | null
  avatar_url: string | null
  scope: string
  refresh_expires_at: Date
  last_synced_at: Date | null
  last_error: string | null
  created_at: Date
} | null) {
  if (!conn) return { connected: false as const }
  return {
    connected: true as const,
    username: conn.username,
    displayName: conn.display_name,
    avatarUrl: conn.avatar_url,
    scopes: conn.scope.split(",").filter(Boolean),
    connectedAt: conn.created_at.toISOString(),
    lastSyncedAt: conn.last_synced_at?.toISOString() ?? null,
    expiresAt: conn.refresh_expires_at.toISOString(),
    needsReconnect: conn.refresh_expires_at.getTime() <= Date.now(),
    lastError: conn.last_error,
  }
}

export async function GET(req: NextRequest) {
  const r = await load(req)
  if (r.error) return r.error
  const conn = await prisma.tikTokConnection.findUnique({ where: { influencer_id: r.influencer.id } })
  return NextResponse.json({ configured: isTikTokConfigured(), ...publicView(conn) })
}

export async function POST(req: NextRequest) {
  const r = await load(req)
  if (r.error) return r.error
  const result = await syncTikTokConnection(r.influencer.id)
  if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: 502 })
  const conn = await prisma.tikTokConnection.findUnique({ where: { influencer_id: r.influencer.id } })
  return NextResponse.json({
    configured: true,
    ...publicView(conn),
    followers: result.data.user.follower_count ?? null,
    videos: result.data.videos.map((v) => ({
      id: v.id,
      url: v.share_url ?? null,
      title: v.title || v.video_description || "",
      cover: v.cover_image_url ?? null,
      postedAt: new Date(v.create_time * 1000).toISOString(),
      views: v.view_count ?? 0,
      likes: v.like_count ?? 0,
      comments: v.comment_count ?? 0,
      shares: v.share_count ?? 0,
    })),
  })
}

export async function DELETE(req: NextRequest) {
  const r = await load(req)
  if (r.error) return r.error
  const conn = await prisma.tikTokConnection.findUnique({ where: { influencer_id: r.influencer.id } })
  if (conn) {
    // Best effort: revoke at TikTok so the app leaves the creator's connected
    // apps list. The local row is removed either way.
    try {
      await revokeToken(decrypt(conn.access_token))
    } catch {
      /* tokens unreadable under this ENCRYPTION_KEY — still forget them */
    }
    await prisma.tikTokConnection.delete({ where: { id: conn.id } })
  }
  return NextResponse.json({ connected: false })
}
