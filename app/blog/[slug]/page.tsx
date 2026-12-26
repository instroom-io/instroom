import type { Metadata } from "next"
import Link from "next/link"
import { notFound, permanentRedirect } from "next/navigation"
import { MainHeader } from "@/components/shared/main-header"
import { MainFooter } from "@/components/shared/main-footer"
import { PostArticle } from "@/components/blog/post-article"
import { findPublishedPost, SITE_URL } from "@/lib/blog"
import { BLOG_SLUG, sizedImage } from "@/lib/blog-fields"

export const dynamic = "force-dynamic"

type Props = { params: Promise<{ slug: string }> }

async function loadPost(params: Props["params"]) {
  const { slug } = await params
  if (!BLOG_SLUG.test(slug.toLowerCase())) notFound()
  const found = await findPublishedPost(slug)
  if (!found) notFound()
  if ("movedTo" in found) permanentRedirect(`/blog/${found.movedTo}`)
  return found.post
}

// JPG at the size social networks ask for; some of them can't show WebP.
const shareImage = (url: string) => sizedImage(url, "f_jpg,q_auto,c_fill,w_1200,h_630")

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const post = await loadPost(params)
  const images = post.cover_url ? [{ url: shareImage(post.cover_url), width: 1200, height: 630, alt: post.cover_alt }] : []
  return {
    title: post.seo_title,
    description: post.seo_description,
    alternates: { canonical: `/blog/${post.slug}` },
    openGraph: {
      type: "article",
      siteName: "Instroom",
      url: `/blog/${post.slug}`,
      title: post.seo_title,
      description: post.seo_description,
      publishedTime: post.published_at ? new Date(post.published_at).toISOString() : undefined,
      modifiedTime: new Date(post.updated_at).toISOString(),
      authors: [post.author],
      images,
    },
    twitter: { card: "summary_large_image", title: post.seo_title, description: post.seo_description, images },
  }
}

export default async function BlogPostPage({ params }: Props) {
  const post = await loadPost(params)
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.seo_description,
    image: post.cover_url ? [shareImage(post.cover_url)] : undefined,
    datePublished: post.published_at ? new Date(post.published_at).toISOString() : undefined,
    dateModified: new Date(post.updated_at).toISOString(),
    author: { "@type": "Person", name: post.author },
    publisher: { "@type": "Organization", name: "Instroom", url: SITE_URL },
    mainEntityOfPage: `${SITE_URL}/blog/${post.slug}`,
  }

  return (
    <div className="font-sans bg-white text-zinc-900 min-h-screen flex flex-col">
      <script
        type="application/ld+json"
        // "<" is escaped so the post's text can't close this script tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }}
      />
      <MainHeader />
      <main className="flex-1 w-full max-w-[760px] mx-auto px-5 sm:px-6 pt-10 pb-20">
        <nav aria-label="Breadcrumb" className="mb-4 text-sm text-zinc-500 break-words">
          <Link href="/blog" className="hover:text-[#0F6B3E] hover:underline">Blog</Link>
          <span aria-hidden="true"> › </span>
          <span aria-current="page">{post.title}</span>
        </nav>
        <PostArticle {...post} />
        <Link
          href="/signup?plan=basic"
          className="mt-10 inline-flex items-center justify-center rounded-xl bg-[#1FAE5B] px-6 py-3 font-semibold text-white hover:bg-[#158a48] transition-colors"
        >
          Sign Up for Free
        </Link>
      </main>
      <MainFooter />
    </div>
  )
}
