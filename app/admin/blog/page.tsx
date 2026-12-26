"use client"

import { useCallback, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { useCachedFetch } from "@/lib/data-cache"
import { formatBlogDate, type BlogPostData, type BlogStatus } from "@/lib/blog-fields"

type Row = Pick<BlogPostData, "id" | "slug" | "title" | "author" | "status" | "published_at" | "updated_at">

const STATUS_STYLE: Record<BlogStatus, string> = {
  published: "bg-green-50 text-green-700 border-green-200",
  draft: "bg-gray-100 text-gray-600 border-gray-200",
}

const URL = "/api/admin/blog"

export default function AdminBlogPage() {
  const [busyId, setBusyId] = useState<string | null>(null)

  const fetchPosts = useCallback(async () => {
    const res = await fetch(URL)
    if (!res.ok) throw new Error(`Failed to load posts (${res.status})`)
    return (await res.json()) as { posts: Row[] }
  }, [])
  const { data, isLoading, error, mutate } = useCachedFetch(URL, fetchPosts)
  const posts = data?.posts ?? []

  const setStatus = async (post: Row, status: BlogStatus) => {
    setBusyId(post.id)
    try {
      const res = await fetch(`${URL}/${post.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      })
      const result = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(result.error)
      mutate({ posts: posts.map((p) => (p.id === post.id ? { ...p, ...result.post } : p)) })
      toast.success(status === "published" ? "Post published" : "Post unpublished")
    } catch (e) {
      toast.error((e as Error).message || "That didn't work. Please try again.")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500">Articles on instroom.io/blog. Drafts are only visible here.</p>
        <Link href="/admin/blog/new" className="text-sm font-medium px-4 py-2 rounded-xl bg-[#1FAE5B] text-white hover:bg-[#178a48]">
          New post
        </Link>
      </div>

      <div className="bg-white border border-[#0F6B3E]/10 rounded-2xl shadow-sm overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr>
              {["Post", "Author", "Status", "Published", "Last updated", ""].map((h) => (
                <th key={h} className="text-left px-4 py-2.5 font-semibold text-gray-600 whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {posts.length === 0 ? (
              <tr>
                <td colSpan={6} className="text-center py-8 text-gray-400">
                  {isLoading ? "Loading…" : error ? "The posts couldn't be loaded. Refresh to try again." : "No posts yet."}
                </td>
              </tr>
            ) : posts.map((post) => (
              <tr key={post.id} className="border-b border-gray-100 hover:bg-gray-50/60">
                <td className="px-4 py-2.5 max-w-sm">
                  <Link href={`/admin/blog/${post.id}`} className="font-medium text-gray-900 hover:text-[#0F6B3E] hover:underline">{post.title}</Link>
                  <div className="text-gray-500 truncate">/blog/{post.slug}</div>
                </td>
                <td className="px-4 py-2.5 text-gray-600">{post.author || "—"}</td>
                <td className="px-4 py-2.5">
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border capitalize ${STATUS_STYLE[post.status]}`}>{post.status}</span>
                </td>
                <td className="px-4 py-2.5 text-gray-500 whitespace-nowrap">{post.published_at ? formatBlogDate(post.published_at) : "—"}</td>
                <td className="px-4 py-2.5 text-gray-500 whitespace-nowrap">{formatBlogDate(post.updated_at)}</td>
                <td className="px-4 py-2.5">
                  <div className="flex items-center justify-end gap-2">
                    {post.status === "published" && (
                      <a href={`/blog/${post.slug}`} target="_blank" rel="noopener" className="text-xs font-medium px-2.5 py-1 rounded-xl border border-gray-200 hover:bg-gray-50">View</a>
                    )}
                    <Link href={`/admin/blog/${post.id}`} className="text-xs font-medium px-2.5 py-1 rounded-xl border border-gray-200 hover:bg-gray-50">Edit</Link>
                    <button
                      disabled={busyId === post.id}
                      onClick={() => setStatus(post, post.status === "published" ? "draft" : "published")}
                      className="text-xs font-medium px-2.5 py-1 rounded-xl border border-gray-200 hover:bg-gray-50 disabled:opacity-50"
                    >
                      {post.status === "published" ? "Unpublish" : "Publish"}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
