"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { PostArticle } from "@/components/blog/post-article"
import { blogFieldsSchema, missingToPublish, slugify, type BlogFields, type BlogPostData, type BlogStatus } from "@/lib/blog-fields"

const EMPTY: BlogFields = {
  title: "", slug: "", seo_title: "", seo_description: "", author: "", cover_url: null, cover_alt: "", body: "",
}

const pickFields = (p: BlogFields): BlogFields => ({
  title: p.title, slug: p.slug, seo_title: p.seo_title, seo_description: p.seo_description,
  author: p.author, cover_url: p.cover_url, cover_alt: p.cover_alt, body: p.body,
})

const INPUT = "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#1FAE5B]/30"
const FILE_INPUT = "block w-full text-sm text-gray-500 file:mr-3 file:rounded-lg file:border file:border-solid file:border-gray-200 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-gray-700 hover:file:bg-gray-50"
const PLAIN_BUTTON = "text-sm font-medium px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-50"
const GREEN_BUTTON = "text-sm font-medium px-4 py-2 rounded-xl bg-[#1FAE5B] text-white hover:bg-[#178a48] disabled:opacity-50"

function Field({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-gray-700">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
    </div>
  )
}

export function PostEditor({ initial }: { initial: BlogPostData | null }) {
  const router = useRouter()
  const [saved, setSaved] = useState(initial)
  const [fields, setFields] = useState<BlogFields>(initial ? pickFields(initial) : EMPTY)
  // A new post's address follows its title until someone types an address.
  const [slugTouched, setSlugTouched] = useState(!!initial)
  const [previewing, setPreviewing] = useState(false)
  const [busy, setBusy] = useState<null | "saving" | "uploading">(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  const live = saved?.status === "published"
  const dirty = JSON.stringify(fields) !== JSON.stringify(saved ? pickFields(saved) : EMPTY)

  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  const set = <K extends keyof BlogFields>(key: K, value: BlogFields[K]) => setFields((f) => ({ ...f, [key]: value }))

  const save = async (status: BlogStatus) => {
    const parsed = blogFieldsSchema.safeParse(fields)
    if (!parsed.success) return void toast.error(parsed.error.issues[0].message)
    const missing = status === "published" ? missingToPublish(parsed.data) : []
    if (missing.length) return void toast.error(`Before publishing, add: ${missing.join(", ")}.`)

    setBusy("saving")
    try {
      const res = await fetch(saved ? `/api/admin/blog/${saved.id}` : "/api/admin/blog", {
        method: saved ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...parsed.data, status }),
      })
      const result = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(result.error)
      const post = result.post as BlogPostData
      toast.success(
        status === "draft" ? (live ? "Post unpublished" : "Draft saved") : live ? "Changes are live" : "Post published"
      )
      if (!saved) {
        // Nothing left to warn about; the edit page loads the saved post.
        setSaved(post)
        setFields(pickFields(post))
        router.replace(`/admin/blog/${post.id}`)
        return
      }
      setSaved(post)
      setFields(pickFields(post))
    } catch (e) {
      toast.error((e as Error).message || "The post wasn't saved. Please try again.")
    } finally {
      setBusy(null)
    }
  }

  const upload = async (input: HTMLInputElement, onUploaded: (url: string) => void) => {
    const file = input.files?.[0]
    input.value = ""
    if (!file) return
    if (file.size > 4 * 1024 * 1024) return void toast.error("The image can be up to 4 MB.")
    setBusy("uploading")
    try {
      const form = new FormData()
      form.append("image", file)
      const res = await fetch("/api/admin/blog/image", { method: "POST", body: form })
      const result = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(result.error)
      onUploaded(result.url)
    } catch (e) {
      toast.error((e as Error).message || "The image wasn't uploaded. Please try again.")
    } finally {
      setBusy(null)
    }
  }

  const insertImage = (url: string) => {
    const at = bodyRef.current?.selectionStart ?? fields.body.length
    setFields((f) => ({ ...f, body: `${f.body.slice(0, at)}\n\n![Describe the image](${url})\n\n${f.body.slice(at)}` }))
  }

  return (
    <div className="flex flex-col gap-5 max-w-[860px]">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-gray-500">
        <Link
          href="/admin/blog"
          onClick={(e) => { if (dirty && !window.confirm("Leave without saving your changes?")) e.preventDefault() }}
          className="hover:text-[#0F6B3E] hover:underline"
        >
          ← All posts
        </Link>
        <span>
          {live ? "Published" : "Draft"}
          {dirty && " · Unsaved changes"}
          {live && saved && (
            <> · <a href={`/blog/${saved.slug}`} target="_blank" rel="noopener" className="text-[#0F6B3E] underline">View post</a></>
          )}
        </span>
      </div>

      {previewing ? (
        <div className="bg-white border border-[#0F6B3E]/10 rounded-2xl shadow-sm p-5 sm:p-8" data-testid="preview">
          <PostArticle {...fields} title={fields.title || "Untitled"} published_at={saved?.published_at ?? null} />
        </div>
      ) : (
        <div className="bg-white border border-[#0F6B3E]/10 rounded-2xl shadow-sm p-5 sm:p-6 flex flex-col gap-5">
          <Field label="Title" htmlFor="title">
            <input
              id="title" className={INPUT} value={fields.title}
              onChange={(e) => {
                const title = e.target.value
                setFields((f) => ({ ...f, title, slug: slugTouched ? f.slug : slugify(title) }))
              }}
            />
          </Field>
          <Field
            label="Address" htmlFor="slug"
            hint={saved?.published_at ? "If you change it, the old address will redirect to the new one." : undefined}
          >
            <div className="flex items-center rounded-lg border border-gray-200 bg-white text-sm focus-within:ring-2 focus-within:ring-[#1FAE5B]/30">
              <span className="pl-3 text-gray-500 whitespace-nowrap">instroom.io/blog/</span>
              <input
                id="slug" className="min-w-0 flex-1 bg-transparent py-2 pr-3 outline-none" value={fields.slug}
                onChange={(e) => { setSlugTouched(true); set("slug", e.target.value) }}
              />
            </div>
          </Field>
          <Field label="Google title" htmlFor="seo_title" hint={`${fields.seo_title.length} characters. Google usually shows about 60.`}>
            <input id="seo_title" className={INPUT} value={fields.seo_title} onChange={(e) => set("seo_title", e.target.value)} />
          </Field>
          <Field label="Google description" htmlFor="seo_description" hint={`${fields.seo_description.length} characters. Google usually shows about 155.`}>
            <textarea id="seo_description" rows={2} className={INPUT} value={fields.seo_description} onChange={(e) => set("seo_description", e.target.value)} />
          </Field>
          <Field label="Author" htmlFor="author">
            <input id="author" className={INPUT} value={fields.author} onChange={(e) => set("author", e.target.value)} />
          </Field>
          <Field label="Cover image" htmlFor="cover" hint="PNG, JPG or WebP, up to 4 MB. Best at 1200 x 630: it's also the image shown when the post is shared.">
            {fields.cover_url && (
              // eslint-disable-next-line @next/next/no-img-element -- uploaded image, address not known at build time
              <img src={fields.cover_url} alt={fields.cover_alt} className="mb-2 max-h-48 rounded-lg border border-gray-200" />
            )}
            <input
              id="cover" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy !== null} className={FILE_INPUT}
              onChange={(e) => upload(e.target, (url) => set("cover_url", url))}
            />
          </Field>
          <Field label="Cover image description" htmlFor="cover_alt" hint="What the image shows, for people who can't see it and for Google.">
            <input id="cover_alt" className={INPUT} value={fields.cover_alt} onChange={(e) => set("cover_alt", e.target.value)} />
          </Field>
          <Field label="Text (Markdown)" htmlFor="body" hint="## Heading · **bold** · - list · 1. numbered list · [link text](https://…) · tables with | between columns">
            <textarea
              id="body" ref={bodyRef} rows={20} className={`${INPUT} font-mono leading-relaxed`}
              value={fields.body} onChange={(e) => set("body", e.target.value)}
            />
          </Field>
          <div>
            <label htmlFor="body_image" className="mb-1.5 block text-sm font-medium text-gray-700">Add an image to the text</label>
            <input
              id="body_image" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy !== null} className={FILE_INPUT}
              onChange={(e) => upload(e.target, insertImage)}
            />
            <p className="mt-1 text-xs text-gray-500">It goes where your cursor is. Then replace &quot;Describe the image&quot;.</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {live ? (
          <button disabled={busy !== null} onClick={() => save("draft")} className={PLAIN_BUTTON}>Unpublish</button>
        ) : (
          <button disabled={busy !== null} onClick={() => save("draft")} className={PLAIN_BUTTON}>Save draft</button>
        )}
        <button onClick={() => setPreviewing((p) => !p)} className={PLAIN_BUTTON}>{previewing ? "Back to editing" : "Preview"}</button>
        <button disabled={busy !== null || (live && !dirty)} onClick={() => save("published")} className={GREEN_BUTTON}>
          {live ? "Update live post" : "Publish"}
        </button>
        {busy && <span className="text-sm text-gray-500">{busy === "saving" ? "Saving…" : "Uploading…"}</span>}
      </div>
    </div>
  )
}
