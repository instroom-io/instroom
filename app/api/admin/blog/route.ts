import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireAdmin, getAdminSession, ADMIN_EMAIL } from "@/lib/admin-auth"
import { logAdminAction } from "@/lib/admin-audit-log"
import { BlogError, createPost, listAllPosts } from "@/lib/blog"
import { blogFieldsSchema } from "@/lib/blog-fields"

const createSchema = blogFieldsSchema.extend({ status: z.enum(["draft", "published"]) })

export async function GET() {
  const gate = await requireAdmin()
  if (gate) return gate
  return NextResponse.json({ posts: await listAllPosts() })
}

export async function POST(req: NextRequest) {
  const gate = await requireAdmin()
  if (gate) return gate
  const session = await getAdminSession()

  const parsed = createSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const { status, ...fields } = parsed.data

  try {
    const post = await createPost(fields, status)
    await logAdminAction({
      adminEmail: session?.user.email || ADMIN_EMAIL,
      action: status === "published" ? "published_blog_post" : "created_blog_post",
      targetType: "blog_post",
      targetId: post.id,
      targetLabel: post.slug,
    })
    return NextResponse.json({ post }, { status: 201 })
  } catch (error) {
    if (error instanceof BlogError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("[blog] create failed:", error)
    return NextResponse.json({ error: "The post wasn't saved. Please try again." }, { status: 500 })
  }
}
