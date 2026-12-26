import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireAdmin, getAdminSession, ADMIN_EMAIL } from "@/lib/admin-auth"
import { logAdminAction } from "@/lib/admin-audit-log"
import { BlogError, updatePost } from "@/lib/blog"
import { blogFieldsSchema } from "@/lib/blog-fields"

const updateSchema = blogFieldsSchema.partial().extend({ status: z.enum(["draft", "published"]).optional() })

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin()
  if (gate) return gate
  const session = await getAdminSession()
  const { id } = await params

  const parsed = updateSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const { status, ...changes } = parsed.data

  try {
    const { before, post } = await updatePost(id, changes, status)
    await logAdminAction({
      adminEmail: session?.user.email || ADMIN_EMAIL,
      action:
        before.status === post.status ? "updated_blog_post"
        : post.status === "published" ? "published_blog_post"
        : "unpublished_blog_post",
      targetType: "blog_post",
      targetId: post.id,
      targetLabel: post.slug,
      details: before.slug === post.slug ? undefined : { oldAddress: before.slug },
    })
    return NextResponse.json({ post })
  } catch (error) {
    if (error instanceof BlogError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("[blog] update failed:", error)
    return NextResponse.json({ error: "The post wasn't saved. Please try again." }, { status: 500 })
  }
}
