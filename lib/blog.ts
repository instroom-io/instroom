import "server-only"
import { cache } from "react"
import { prisma, withDbRetry } from "@/lib/prisma"
import { missingToPublish, type BlogFields, type BlogPostData, type BlogStatus } from "@/lib/blog-fields"

export const SITE_URL = "https://instroom.io"

// This database's connections can't carry 4-byte characters (emoji) in either
// direction; see withUtf8mb4 in lib/prisma.ts. Stored as &#x1F600; instead,
// which also keeps public reads on the pooled client.
const encode = (s: string) => s.replace(/[\u{10000}-\u{10FFFF}]/gu, (c) => `&#x${c.codePointAt(0)!.toString(16).toUpperCase()};`)
const decode = (s: string) =>
  s.replace(/&#x([0-9A-F]{5,6});/g, (raw, hex) => {
    const code = parseInt(hex, 16)
    return code >= 0x10000 && code <= 0x10ffff ? String.fromCodePoint(code) : raw
  })

function mapStrings<T extends object>(row: T, fn: (s: string) => string): T {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "string" ? fn(v) : v])) as T
}

const LIST_FIELDS = {
  id: true, slug: true, title: true, seo_description: true, author: true, cover_url: true, cover_alt: true,
  status: true, published_at: true, updated_at: true,
} as const

// ── Public: published posts only ─────────────────────────────────────────────

export async function listPublishedPosts() {
  const rows = await withDbRetry(() =>
    prisma.blogPost.findMany({
      where: { status: "published" },
      orderBy: [{ published_at: "desc" }, { id: "desc" }],
      select: LIST_FIELDS,
    })
  )
  return rows.map((r) => mapStrings(r, decode))
}

/** The published post at this address, or the address it has moved to. */
export const findPublishedPost = cache(
  async (slug: string): Promise<{ post: BlogPostData } | { movedTo: string } | null> => {
    const row = await withDbRetry(() => prisma.blogPost.findFirst({ where: { slug, status: "published" } }))
    if (row) {
      // The database ignores capitals and accents; only one address is the real one.
      return row.slug === slug ? { post: mapStrings(row, decode) as BlogPostData } : { movedTo: row.slug }
    }
    const old = await withDbRetry(() => prisma.blogSlugRedirect.findUnique({ where: { slug } }))
    if (!old) return null
    const target = await withDbRetry(() =>
      prisma.blogPost.findFirst({ where: { id: old.post_id, status: "published" }, select: { slug: true } })
    )
    return target ? { movedTo: target.slug } : null
  }
)

// ── Admin ────────────────────────────────────────────────────────────────────

/** A problem the admin can fix; the message is shown to them. */
export class BlogError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409) {
    super(message)
  }
}

export async function listAllPosts() {
  const rows = await withDbRetry(() => prisma.blogPost.findMany({ orderBy: { updated_at: "desc" }, select: LIST_FIELDS }))
  return rows.map((r) => mapStrings(r, decode))
}

export async function getPost(id: string): Promise<BlogPostData | null> {
  const row = await withDbRetry(() => prisma.blogPost.findUnique({ where: { id } }))
  return row ? (mapStrings(row, decode) as BlogPostData) : null
}

function assertPublishable(fields: BlogFields) {
  const missing = missingToPublish(fields)
  if (missing.length) throw new BlogError(`Before publishing, add: ${missing.join(", ")}.`, 400)
}

/** An old address keeps redirecting to its own post, so no other post may take it. */
async function assertAddressFree(slug: string, postId: string | null) {
  const [post, old] = await Promise.all([
    prisma.blogPost.findUnique({ where: { slug }, select: { id: true } }),
    prisma.blogSlugRedirect.findUnique({ where: { slug } }),
  ])
  if (post && post.id !== postId) throw new BlogError("Another post already uses this address.", 409)
  if (old && old.post_id !== postId) {
    throw new BlogError("This address belonged to another post and still redirects to it. Choose a different one.", 409)
  }
}

async function saving<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") throw new BlogError("Another post already uses this address.", 409)
    throw error
  }
}

export async function createPost(fields: BlogFields, status: BlogStatus): Promise<BlogPostData> {
  if (status === "published") assertPublishable(fields)
  await assertAddressFree(fields.slug, null)
  const row = await saving(() =>
    prisma.blogPost.create({
      data: { ...mapStrings(fields, encode), status, published_at: status === "published" ? new Date() : null },
    })
  )
  return mapStrings(row, decode) as BlogPostData
}

export async function updatePost(id: string, changes: Partial<BlogFields>, status?: BlogStatus): Promise<{ before: BlogPostData; post: BlogPostData }> {
  const before = await getPost(id)
  if (!before) throw new BlogError("This post no longer exists.", 404)
  const next = { ...before, ...changes, status: status ?? before.status }
  if (next.status === "published") assertPublishable(next)

  const moved = next.slug !== before.slug
  if (moved) await assertAddressFree(next.slug, id)

  const update = prisma.blogPost.update({
    where: { id },
    data: {
      ...mapStrings(changes, encode),
      status: next.status,
      published_at: before.published_at ?? (next.status === "published" ? new Date() : null),
    },
  })
  const row = await saving(async () => {
    if (!moved) return update
    const [saved] = await prisma.$transaction([
      update,
      // Moving back to an earlier address: it's the real one again.
      prisma.blogSlugRedirect.deleteMany({ where: { slug: next.slug, post_id: id } }),
      // Only an address the public has seen needs a redirect.
      ...(before.published_at ? [prisma.blogSlugRedirect.create({ data: { slug: before.slug, post_id: id } })] : []),
    ])
    return saved
  })
  return { before, post: mapStrings(row, decode) as BlogPostData }
}
