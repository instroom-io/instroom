import type { Metadata } from "next"
import Link from "next/link"
import { MainHeader } from "@/components/shared/main-header"
import { MainFooter } from "@/components/shared/main-footer"
import { listPublishedPosts } from "@/lib/blog"
import { formatBlogDate, sizedImage } from "@/lib/blog-fields"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Blog | Instroom",
  description: "Practical guides to influencer marketing for brands, agencies and freelancers, from the team behind Instroom.",
  alternates: { canonical: "/blog" },
}

export default async function BlogPage() {
  const posts = await listPublishedPosts()

  return (
    <div className="font-sans bg-white text-zinc-900 min-h-screen flex flex-col">
      <MainHeader />
      <main className="flex-1 w-full max-w-[1100px] mx-auto px-5 sm:px-6 pt-12 pb-20">
        <h1
          className="text-[#0F6B3E] font-extrabold leading-tight tracking-[-0.02em]"
          style={{ fontFamily: "'Manrope', sans-serif", fontSize: "clamp(2rem, 5vw, 3rem)" }}
        >
          Blog
        </h1>
        {posts.length === 0 ? (
          <p className="mt-6 text-zinc-500">No articles yet. Please check back soon.</p>
        ) : (
          <ul className="mt-10 grid gap-x-8 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
            {posts.map((post) => (
              <li key={post.id} className="min-w-0">
                <Link href={`/blog/${post.slug}`} className="group block">
                  {post.cover_url && (
                    // eslint-disable-next-line @next/next/no-img-element -- Cloudinary already sizes it
                    <img
                      src={sizedImage(post.cover_url, "f_auto,q_auto,c_fill,w_800,h_450")}
                      alt={post.cover_alt}
                      className="w-full aspect-video object-cover rounded-2xl bg-[#E3F2E8]"
                    />
                  )}
                  <h2 className="mt-4 text-xl font-bold leading-snug break-words group-hover:text-[#0F6B3E]">{post.title}</h2>
                  <p className="mt-2 text-sm text-zinc-600 line-clamp-3 break-words">{post.seo_description}</p>
                  <p className="mt-3 text-sm text-zinc-500">
                    {post.author}
                    {post.published_at && ` · ${formatBlogDate(post.published_at)}`}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
      <MainFooter />
    </div>
  )
}
