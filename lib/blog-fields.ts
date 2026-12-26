import { z } from "zod"

/** Rules shared by the editor (browser) and the admin API (server). */

export const BLOG_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const COVER_HOST = "https://res.cloudinary.com/"

export const blogFieldsSchema = z.object({
  title: z.string().trim().min(1, "Add a title.").max(150, "The title can be up to 150 characters."),
  slug: z
    .string()
    .trim()
    .min(1, "Add an address.")
    .max(120, "The address can be up to 120 characters.")
    .regex(BLOG_SLUG, "The address can only have small letters, numbers and single dashes."),
  seo_title: z.string().trim().max(150, "The Google title can be up to 150 characters."),
  seo_description: z.string().trim().max(400, "The Google description can be up to 400 characters."),
  author: z.string().trim().max(100, "The author can be up to 100 characters."),
  cover_url: z
    .string()
    .max(500)
    .refine((v) => v.startsWith(COVER_HOST), "Upload the cover image here.")
    .nullable(),
  cover_alt: z.string().trim().max(200, "The image description can be up to 200 characters."),
  body: z.string().max(200_000, "The text is too long."),
})

export type BlogFields = z.infer<typeof blogFieldsSchema>
export type BlogStatus = "draft" | "published"

export type BlogPostData = BlogFields & {
  id: string
  status: BlogStatus
  published_at: Date | string | null
  created_at: Date | string
  updated_at: Date | string
}

/** What a post still needs before the public may see it. */
export function missingToPublish(f: BlogFields): string[] {
  const missing: string[] = []
  if (!f.seo_title.trim()) missing.push("Google title")
  if (!f.seo_description.trim()) missing.push("Google description")
  if (!f.author.trim()) missing.push("author")
  if (!f.cover_url) missing.push("cover image")
  if (!f.cover_alt.trim()) missing.push("cover image description")
  if (!f.body.trim()) missing.push("text")
  return missing
}

export function slugify(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 120)
    .replace(/^-+|-+$/g, "")
}

export function formatBlogDate(date: Date | string): string {
  return new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Manila" })
}

/** Cloudinary resizes on request when the size is part of the address. */
export function sizedImage(url: string, transformation: string): string {
  return url.startsWith(COVER_HOST) ? url.replace("/image/upload/", `/image/upload/${transformation}/`) : url
}
