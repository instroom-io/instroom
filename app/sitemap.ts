import type { MetadataRoute } from "next"
import { listPublishedPosts } from "@/lib/blog"

// Published posts appear without a release.
export const dynamic = "force-dynamic"

const PATHS = [
  "",
  "/landing-nav/features",
  "/landing-nav/pricing",
  "/chrome-extension",
  "/solutions?type=dtc",
  "/solutions?type=agency",
  "/solutions?type=freelancer",
  "/about",
  "/terms-of-service",
  "/privacy",
  "/refund",
]

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages = PATHS.map((path) => ({ url: `https://instroom.io${path}` }))
  try {
    const posts = await listPublishedPosts()
    if (posts.length === 0) return pages
    return [
      ...pages,
      { url: "https://instroom.io/blog" },
      ...posts.map((post) => ({ url: `https://instroom.io/blog/${post.slug}`, lastModified: post.updated_at })),
    ]
  } catch (error) {
    // The other pages still belong in the sitemap when the database is away.
    console.error("[sitemap] blog posts left out:", error)
    return pages
  }
}
