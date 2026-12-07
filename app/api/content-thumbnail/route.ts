// app/api/content-thumbnail/route.ts
// GET ?url=<Instagram or TikTok post link>&brandId=<brand> → the post's cover image.
//
// For the Content page's posts that have no archived thumbnail (posts typed in
// by hand, or detected where Cloudinary wasn't configured). In order:
//   1. a copy this route saved to Cloudinary earlier (free);
//   2. free sources — Instagram's instagram.com/p/<code>/media/?size=l
//      redirect, TikTok via tikwm (already used by the TikTok downloader);
//   3. Instagram only, when Instagram refuses the free link (it blocks cloud
//      servers such as Vercel's): Scrape Creators, 1 credit, saved to
//      Cloudinary so each post is paid for once. Only for posts that belong to
//      a brand the user can access, so nobody can spend credits on any link.
// shortcut: the free sources are unofficial and can break or rate-limit.

import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth/next"
import { v2 as cloudinary } from "cloudinary"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { checkBrandAccess } from "@/lib/brand-access"
import { isMediaArchiveConfigured } from "@/lib/post-tracker/media"
import { fetchInstagramPostDetails, isScrapeCreatorsConfigured } from "@/lib/scrapecreators"

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
const IMAGE_HOSTS = /(^|\.)(cdninstagram\.com|fbcdn\.net|tiktokcdn\.com|tiktokcdn-eu\.com|tiktokcdn-us\.com|tikwm\.com|instagram\.com|res\.cloudinary\.com)$/i
const LOG = "[content-thumbnail]"

const notFound = () => new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, max-age=600" } })

/** Fetch an image from a known media host; null unless it really is an image. */
async function fetchImage(url: string, referer: string): Promise<{ body: ArrayBuffer; type: string } | null> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Referer: referer, Accept: "image/*" },
    signal: AbortSignal.timeout(10_000),
  })
  const type = res.headers.get("content-type") ?? ""
  if (!res.ok || !type.startsWith("image/") || !IMAGE_HOSTS.test(new URL(res.url).hostname)) return null
  return { body: await res.arrayBuffer(), type }
}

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

/** Deterministic Cloudinary id per post, so a saved copy is found again without a DB row. */
const savedId = (code: string) => `post-tracker/content-thumbs/ig_${code}`
/** Saved stills live under image/, saved reels under video/ (served as a .jpg frame). */
const savedUrls = (code: string) => {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME
  return [`https://res.cloudinary.com/${cloud}/image/upload/${savedId(code)}.jpg`, `https://res.cloudinary.com/${cloud}/video/upload/${savedId(code)}.jpg`]
}

/** Does this brand have this Instagram post (detected, or on a card)? */
async function brandHasPost(brandId: string, code: string): Promise<boolean> {
  const [detected, onCard] = await Promise.all([
    prisma.detectedPost.findFirst({ where: { brand_id: brandId, post_url: { contains: code } }, select: { id: true } }),
    prisma.brandInfluencer.findFirst({
      where: { brand_id: brandId, OR: [{ post_url: { contains: code } }, { product_details: { contains: code } }] },
      select: { id: true },
    }),
  ])
  return Boolean(detected || onCard)
}

/** 1 Scrape Creators credit: the post's first media item, copied into Cloudinary. */
async function paidInstagramThumbnail(code: string): Promise<string | null> {
  const res = await fetchInstagramPostDetails(code)
  if (!res.ok) {
    console.warn(`${LOG} Scrape Creators ${code}: ${res.error}`)
    return null
  }
  const item = res.data.media.items[0]
  if (!item) return null
  const uploaded = await cloudinary.uploader.upload(item.url, {
    public_id: savedId(code),
    overwrite: true,
    resource_type: item.kind === "video" ? "video" : "image",
    timeout: 120_000,
  })
  console.log(`${LOG} saved ${code} to Cloudinary (${item.kind}, ${res.units ?? "?"} credit)`)
  return item.kind === "video" ? savedUrls(code)[1] : uploaded.secure_url
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return new NextResponse(null, { status: 401 })

  const raw = req.nextUrl.searchParams.get("url") ?? ""
  const brandId = req.nextUrl.searchParams.get("brandId")
  let post: URL
  try { post = new URL(raw) } catch { return new NextResponse(null, { status: 400 }) }
  const host = post.hostname.toLowerCase()
  const serve = (img: { body: ArrayBuffer; type: string }) =>
    new NextResponse(img.body, { headers: { "Content-Type": img.type, "Cache-Control": "private, max-age=86400" } })

  try {
    if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
      const cover = await tiktokCover(post.toString())
      const img = cover ? await fetchImage(cover, "https://www.tiktok.com/") : null
      return img ? serve(img) : notFound()
    }
    if (host !== "instagram.com" && !host.endsWith(".instagram.com")) return new NextResponse(null, { status: 400 })

    const code = post.pathname.match(/\/(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/)?.[1]
    if (!code) return new NextResponse(null, { status: 400 })

    const canSave = isMediaArchiveConfigured()
    if (canSave) {
      for (const url of savedUrls(code)) {
        const img = await fetchImage(url, "").catch(() => null)
        if (img) return serve(img)
      }
    }

    const free = await fetchImage(`https://www.instagram.com/p/${code}/media/?size=l`, "https://www.instagram.com/").catch(() => null)
    if (free) return serve(free)

    if (!canSave || !isScrapeCreatorsConfigured() || !brandId) return notFound()
    if (!(await checkBrandAccess(brandId, session.user.id)) || !(await brandHasPost(brandId, code))) return notFound()
    const savedUrl = await paidInstagramThumbnail(code)
    const img = savedUrl ? await fetchImage(savedUrl, "") : null
    return img ? serve(img) : notFound()
  } catch (err) {
    console.warn(LOG, host, (err as Error)?.message)
    return notFound()
  }
}
