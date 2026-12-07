// app/api/brand/[brandId]/content/route.ts
// GET — automatically detected posts for the Content page. Read-only.
// Posts logged by hand live on the deliverables, which the page already gets
// from the Post Tracker's closed list; this adds the detected ones (and their
// archived thumbnails) so the page can merge both by post URL.

import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { checkBrandAccess } from "@/lib/brand-access"

// shortcut: newest 1000 detected posts only, add paging if a brand outgrows it
const MAX_POSTS = 1000

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ brandId: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { brandId } = await params
    const brand = await checkBrandAccess(brandId, session.user.id)
    if (!brand) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const posts = await prisma.detectedPost.findMany({
      where: { brand_id: brandId },
      orderBy: { detected_at: "desc" },
      take: MAX_POSTS,
      select: {
        brand_influencer_id: true,
        platform: true,
        post_url: true,
        published_at: true,
        detected_at: true,
        like_count: true,
        comment_count: true,
        view_count: true,
        media: true,
      },
    })

    return NextResponse.json({
      posts: posts.map((p) => ({
        brandInfluencerId: p.brand_influencer_id,
        platform: p.platform,
        postUrl: p.post_url,
        publishedAt: p.published_at ?? p.detected_at,
        likes: p.like_count,
        comments: p.comment_count,
        views: p.view_count,
        media: p.media,
      })),
    })
  } catch (error) {
    console.error("[GET /brand/content]", error)
    return NextResponse.json({ error: "Failed to load content" }, { status: 500 })
  }
}
