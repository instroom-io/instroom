import type { MetadataRoute } from "next"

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

export default function sitemap(): MetadataRoute.Sitemap {
  return PATHS.map((path) => ({ url: `https://instroom.io${path}` }))
}
