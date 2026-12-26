import { notFound } from "next/navigation"
import { requireAdmin } from "@/lib/admin-auth"
import { getPost } from "@/lib/blog"
import { PostEditor } from "@/components/blog/post-editor"

export default async function EditBlogPostPage({ params }: { params: Promise<{ id: string }> }) {
  // Pages and layouts render side by side, so the layout's check alone doesn't
  // keep a draft out of the response.
  if (await requireAdmin()) notFound()
  const post = await getPost((await params).id)
  if (!post) notFound()
  return <PostEditor key={post.id} initial={post} />
}
