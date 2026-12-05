// app/api/content-thumbnail/route.ts
// GET ?url=<Instagram or TikTok post link> → the post's cover image.
//
// For the Content page's posts that have no archived thumbnail (posts typed in
// by hand, or detected where Cloudinary wasn't configured). Free sources, no
// credits, nothing stored:
//   • Instagram: instagram.com/p/<code>/media/?size=l redirects to the image;
//   • TikTok: tikwm's public API (already used by the TikTok downloader tool).
// shortcut: both are unofficial and can break or rate-limit; archive to
// Cloudinary instead if the team relies on them heavily.

import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
const IMAGE_HOSTS = /(^|\.)(cdninstagram\.com|fbcdn\.net|tiktokcdn\.com|tiktokcdn-eu\.com|tiktokcdn-us\.com|tikwm\.com)$/i

const notFound = () => new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, max-age=600" } })

async function tiktokCover(postUrl: string): Promise<string | null> {
  const res = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(postUrl)}`, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return null
  const json = await res.json().catch(() => null)
  const cover: unknown = json?.data?.cover || json?.data?.origin_cover
  if (json?.code !== 0 || typeof cover !== "string" || !cover) return null
  return cover.startsWith("http") ? cover : `https://www.tikwm.com${cover}`
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return new NextResponse(null, { status: 401 })

  const raw = req.nextUrl.searchParams.get("url") ?? ""
  let post: URL
  try { post = new URL(raw) } catch { return new NextResponse(null, { status: 400 }) }
  const host = post.hostname.toLowerCase()

  try {
    let imageUrl: string | null = null
    let referer = "https://www.instagram.com/"
    if (host === "instagram.com" || host.endsWith(".instagram.com")) {
      const code = post.pathname.match(/\/(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/)?.[1]
      if (!code) return new NextResponse(null, { status: 400 })
      imageUrl = `https://www.instagram.com/p/${code}/media/?size=l`
    } else if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
      imageUrl = await tiktokCover(post.toString())
      referer = "https://www.tiktok.com/"
    } else {
      return new NextResponse(null, { status: 400 })
    }
    if (!imageUrl) return notFound()

    const image = await fetch(imageUrl, {
      headers: { "User-Agent": UA, Referer: referer, Accept: "image/*" },
      signal: AbortSignal.timeout(10_000),
    })
    // Only serve images that ended up on a known media CDN.
    const finalHost = new URL(image.url).hostname
    const type = image.headers.get("content-type") ?? ""
    if (!image.ok || !type.startsWith("image/") || (!IMAGE_HOSTS.test(finalHost) && !finalHost.endsWith("instagram.com"))) {
      return notFound()
    }

    return new NextResponse(await image.arrayBuffer(), {
      headers: { "Content-Type": type, "Cache-Control": "private, max-age=86400" },
    })
  } catch (err) {
    console.warn("[content-thumbnail]", host, (err as Error)?.message)
    return notFound()
  }
}
