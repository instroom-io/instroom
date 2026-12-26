import Markdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import { formatBlogDate, sizedImage } from "@/lib/blog-fields"

/* eslint-disable @next/next/no-img-element -- Cloudinary already sizes these, and body images can come from any site */

// The page title is the only h1, so a "#" heading in the text becomes an h2.
const COMPONENTS: Components = {
  h1: ({ children }) => <h2>{children}</h2>,
  img: ({ src, alt }) =>
    typeof src === "string" && src ? <img src={sizedImage(src, "f_auto,q_auto,c_limit,w_1520")} alt={alt ?? ""} loading="lazy" /> : null,
  table: ({ children }) => (
    <div className="blog-table">
      <table>{children}</table>
    </div>
  ),
}

export type PostArticleProps = {
  title: string
  author: string
  cover_url: string | null
  cover_alt: string
  body: string
  published_at: Date | string | null
  updated_at?: Date | string
}

/** One post, used by both the public page and the editor's preview. */
export function PostArticle({ title, author, cover_url, cover_alt, body, published_at, updated_at }: PostArticleProps) {
  const published = published_at ? formatBlogDate(published_at) : "Not published yet"
  const updated = published_at && updated_at ? formatBlogDate(updated_at) : null

  return (
    <article>
      <h1
        className="text-[#0F6B3E] font-extrabold leading-[1.15] tracking-[-0.02em] break-words"
        style={{ fontFamily: "'Manrope', sans-serif", fontSize: "clamp(1.875rem, 5vw, 2.75rem)" }}
      >
        {title}
      </h1>
      <p className="mt-3 text-sm text-zinc-500">
        {author && `${author} · `}
        {published}
        {updated && updated !== published && ` · Updated ${updated}`}
      </p>
      {cover_url && (
        <img
          src={sizedImage(cover_url, "f_auto,q_auto,c_limit,w_1520")}
          alt={cover_alt}
          className="mt-7 w-full h-auto rounded-2xl"
        />
      )}
      <div className="blog-body mt-8">
        {/* Raw HTML is dropped and javascript: links are blanked, so a pasted script can't run. */}
        <Markdown remarkPlugins={[remarkGfm]} skipHtml components={COMPONENTS}>
          {body}
        </Markdown>
      </div>
    </article>
  )
}
