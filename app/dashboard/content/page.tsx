// app/dashboard/content/page.tsx
// Every creator's posted content for the selected brand, in one list — so the
// team can review posts without opening each influencer's profile.
//
// Read-only. Sources, merged by post URL:
//   • deliverables (lib/deliverables.ts) from the Post Tracker's closed list —
//     the source of truth, same cached read the Post Tracker board uses;
//   • automatically detected posts (/api/brand/[brandId]/content), which add
//     archived thumbnails and any post not yet on a card.
// Posts with no archived thumbnail get one from /api/content-thumbnail.

"use client"

import { useMemo, useState, Suspense } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { IconSearch, IconX, IconExternalLink, IconBrandGoogleDrive, IconPhoto, IconEye, IconHeart, IconMessageCircle } from "@tabler/icons-react"
import { useClosedData, type ClosedInfluencer } from "@/hooks/useClosedData"
import { useCachedFetch } from "@/lib/data-cache"
import { getDeliverables, deliverablePostUrl, effectiveUsageRights } from "@/lib/deliverables"
import { PlatformIcon } from "@/components/table-sheet/ui-atoms"
import { getPlatformLabel } from "@/components/table-sheet/utils"
import { DataSyncStatus } from "@/components/data-sync-status"
import { StaleDataNotice } from "@/components/stale-data-notice"
import { BoardSkeleton } from "@/components/shared/skeletons"
import { SubscriptionGate } from "@/components/ui/subscription-gate"
import { useSubscriptionGate } from "@/hooks/useSubscriptionGate"
import { CAMPAIGN_TYPES, CampaignBadge } from "../post-tracker/campaign-types"

type DetectedContent = {
  brandInfluencerId: string
  platform: string
  postUrl: string
  publishedAt: string | null
  likes: number | null
  comments: number | null
  views: number | null
  media: { url: string; type: "video" | "image"; driveFileId?: string }[] | null
}

type ContentRow = {
  key: string
  inf: ClosedInfluencer
  postUrl: string
  postedAt: string | null
  views: number | null
  likes: number | null
  comments: number | null
  driveLink: string
  thumbnail: string | null
  /** Usage rights for this post: "granted" | "pending" | "not_granted" | "" (not discussed). */
  rights: UsageRights
}

// ─── Usage rights (INS-025) ───────────────────────────────────────────────────
// Shown on every card so nobody reshares or boosts a post without rights. Same
// values and words as the Usage rights dropdown in the creator's Post tab,
// which stays the place to edit them. Word + colour, never colour alone.
type UsageRights = "granted" | "pending" | "not_granted" | ""
const RIGHTS: { value: UsageRights; label: string; className: string; hint: string }[] = [
  { value: "granted",     label: "Granted",       className: "bg-green-50 text-green-700 border-green-200", hint: "You may reuse this post (reshare or run as an ad)." },
  { value: "pending",     label: "Pending",       className: "bg-amber-50 text-amber-800 border-amber-200", hint: "Usage rights asked for but not confirmed yet. Don't reuse it yet." },
  { value: "not_granted", label: "Not granted",   className: "bg-red-50 text-red-700 border-red-200",       hint: "The creator didn't grant usage rights. Don't reuse this post." },
  { value: "",            label: "Not discussed", className: "bg-gray-100 text-gray-600 border-gray-200",   hint: "Usage rights not discussed yet. Agree them before reusing this post." },
]
const rightsOf = (v: unknown): UsageRights =>
  v === "granted" || v === "pending" || v === "not_granted" ? v : ""

function RightsBadge({ rights }: { rights: UsageRights }) {
  const r = RIGHTS.find(x => x.value === rights)!
  return (
    <span title={`${r.hint} Edit it in the creator's Post tab.`}
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${r.className}`}>
      Rights: {r.label}
    </span>
  )
}

/** Same post, however the link was pasted: Instagram by shortcode, else the bare URL. */
function postKey(url: string): string {
  const ig = url.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/i)
  if (ig) return `ig:${ig[1]}`
  return url.trim().toLowerCase().replace(/[?#].*$/, "").replace(/\/+$/, "")
}

/** First archived image, or a video's first frame (Cloudinary serves it as .jpg). */
function thumbnailOf(media: DetectedContent["media"]): string | null {
  if (!Array.isArray(media) || media.length === 0) return null
  const item = media.find(m => m.type === "image") ?? media.find(m => m.type === "video")
  // Saved to the brand's Drive as "anyone with the link", so Drive's own thumbnail loads without sign-in
  // (lh3 directly: the drive.google.com/thumbnail redirect fails in a browser signed in to Google).
  if (item?.driveFileId) return `https://lh3.googleusercontent.com/d/${item.driveFileId}=w640`
  if (item?.type === "image") return item.url
  return item?.url.includes("res.cloudinary.com") ? item.url.replace(/\.[a-z0-9]+$/i, ".jpg") : null
}

/** The video's copy in the brand's Google Drive, when detection saved it there. */
function driveLinkOf(media: DetectedContent["media"]): string {
  return (Array.isArray(media) && media.find(m => m.driveFileId)?.url) || ""
}

/** User-typed links: only open http(s). */
const isHttp = (url: string) => /^https?:\/\//i.test(url)

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)

function buildRows(influencers: ClosedInfluencer[], detected: DetectedContent[]): ContentRow[] {
  const rows = new Map<string, ContentRow>()
  const byId = new Map(influencers.map(inf => [inf.id, inf]))

  for (const inf of influencers) {
    const list = getDeliverables(inf.paidCollabData)
    const add = (postUrl: string, d: Partial<{ postDate: string; views: number | null; likes: number | null; comments: number | null; driveLink: string; usageRights: string }>, first: boolean) => {
      const key = postKey(postUrl)
      if (!key || !isHttp(postUrl) || rows.has(key)) return
      // A single post's numbers may only exist at row level (typed before deliverables).
      const single = list.length <= 1
      const drive = (d.driveLink || (first ? inf.driveLink : "") || "").trim()
      rows.set(key, {
        key, inf, postUrl,
        postedAt: d.postDate || (first ? inf.postedAt : null),
        views: num(d.views) ?? (single ? num(inf.viewsCount) : null),
        likes: num(d.likes) ?? (single ? num(inf.likesCount) : null),
        comments: num(d.comments) ?? (single ? num(inf.commentsCount) : null),
        driveLink: isHttp(drive) ? drive : "",
        thumbnail: null,
        // Per-deliverable rights first, then the creator's own.
        rights: rightsOf(effectiveUsageRights({ usageRights: d.usageRights } as Parameters<typeof effectiveUsageRights>[0], inf.usageRights)),
      })
    }
    if (list.length === 0) {
      if (inf.postUrl?.trim()) add(inf.postUrl.trim(), {}, true)
    } else {
      list.forEach((d, i) => {
        const url = deliverablePostUrl(d, i, inf.postUrl)
        if (url) add(url, d, i === 0)
      })
    }
  }

  for (const p of detected) {
    const key = postKey(p.postUrl)
    const existing = rows.get(key)
    if (existing) {
      existing.thumbnail ??= thumbnailOf(p.media)
      existing.driveLink ||= driveLinkOf(p.media)
      existing.postedAt ||= p.publishedAt
      existing.views ??= num(p.views)
      existing.likes ??= num(p.likes)
      existing.comments ??= num(p.comments)
      continue
    }
    // Only influencers still on the brand's Post Tracker board.
    const inf = byId.get(p.brandInfluencerId)
    if (!inf || !isHttp(p.postUrl)) continue
    rows.set(key, {
      key, inf, postUrl: p.postUrl, postedAt: p.publishedAt,
      views: num(p.views), likes: num(p.likes), comments: num(p.comments),
      driveLink: driveLinkOf(p.media), thumbnail: thumbnailOf(p.media),
      rights: rightsOf(inf.usageRights),
    })
  }

  return [...rows.values()].sort((a, b) => (Date.parse(b.postedAt ?? "") || 0) - (Date.parse(a.postedAt ?? "") || 0))
}

type DateRange = "7" | "30" | "90" | "all" | "custom"
const DATE_RANGES: [DateRange, string][] = [["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["all", "All time"], ["custom", "Custom range"]]
const RANGE_DAYS: Record<DateRange, number | null> = { "7": 7, "30": 30, "90": 90, all: null, custom: null }
/** One selectable row: a native checkbox or radio, selected in black. */
function FilterOption({ checked, onToggle, radio, children }: { checked: boolean; onToggle: () => void; radio?: boolean; children: React.ReactNode }) {
  return (
    <label className="flex items-center gap-2 py-1 cursor-pointer text-sm text-gray-700">
      <input type={radio ? "radio" : "checkbox"} name={radio ? "content-range" : undefined} checked={checked} onChange={onToggle} className="w-4 h-4 accent-gray-900 cursor-pointer" />
      {children}
    </label>
  )
}

function FilterGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={title} className="flex flex-col gap-0.5 border-t border-gray-100 pt-3">
      <p className="text-xs font-bold text-gray-800 uppercase tracking-wide mb-1">{title}</p>
      {children}
    </div>
  )
}

const fmtNum = (v: number | null) => (v == null ? "—" : v.toLocaleString())
const fmtDate = (v: string | null) => {
  const t = v ? Date.parse(v) : NaN
  return Number.isNaN(t) ? "—" : new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })
}

export default function ContentPage() {
  return (
    <Suspense fallback={<BoardSkeleton label="Fetching data..." />}>
      <ContentList />
    </Suspense>
  )
}

function ContentList() {
  const brandId = useSearchParams().get("brandId") ?? undefined
  const { isSubscribed, status: subscriptionStatus } = useSubscriptionGate(brandId)
  const { data: influencers, isLoading, error, hasGivenUp, refetch } = useClosedData(brandId)
  const detectedKey = brandId ? `/api/brand/${brandId}/content` : null
  const { data: detected } = useCachedFetch<{ posts: DetectedContent[] }>(detectedKey, async () => {
    const res = await fetch(detectedKey!)
    if (!res.ok) throw new Error("Failed to load detected posts")
    return res.json()
  })

  const [search, setSearch] = useState("")
  const [platforms, setPlatforms] = useState<string[]>([])
  const [types, setTypes] = useState<string[]>([])
  const [rightsFilter, setRightsFilter] = useState<UsageRights[]>([])
  const [range, setRange] = useState<DateRange>("all")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")

  const rows = useMemo(() => buildRows(influencers, detected?.posts ?? []), [influencers, detected])
  const platformOptions = useMemo(() => [...new Set(rows.map(r => getPlatformLabel(r.inf.platform)).filter(Boolean))].sort(), [rows])
  // Only collab types this brand's posts actually have; unset reads as Gifting, like CampaignBadge.
  const typeOptions = useMemo(() => [...new Set(rows.map(r => r.inf.campaignType || "gifting"))]
    .map(value => ({ value, label: CAMPAIGN_TYPES.find(t => t.value === value)?.label ?? value })), [rows])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^@/, "")
    // Date inputs are local days; compare on the same local-day basis.
    const days = RANGE_DAYS[range]
    const fromT = range === "custom" ? (from ? new Date(`${from}T00:00:00`).getTime() : null)
      : days ? Date.now() - days * 86_400_000 : null
    const toT = range === "custom" && to ? new Date(`${to}T23:59:59.999`).getTime() : null
    return rows.filter(r => {
      if (q && !r.inf.influencer.toLowerCase().includes(q) && !r.inf.handle.toLowerCase().includes(q)) return false
      if (platforms.length && !platforms.includes(getPlatformLabel(r.inf.platform))) return false
      if (types.length && !types.includes(r.inf.campaignType || "gifting")) return false
      if (rightsFilter.length && !rightsFilter.includes(r.rights)) return false
      if (fromT != null || toT != null) {
        const t = Date.parse(r.postedAt ?? "")
        if (Number.isNaN(t)) return false
        if (fromT != null && t < fromT) return false
        if (toT != null && t > toT) return false
      }
      return true
    })
  }, [rows, search, platforms, types, rightsFilter, range, from, to])

  if (!brandId) return <div className="flex items-center justify-center h-64 text-sm text-gray-500">Select a workspace to see its content.</div>
  if (isLoading) return <BoardSkeleton label="Fetching data..." />
  if (hasGivenUp && influencers.length === 0) return <div className="flex flex-col items-center justify-center h-64 gap-3"><p className="text-gray-600 text-sm">{error}</p><button onClick={refetch} className="text-[13px] px-4 py-2 rounded-lg border border-gray-200 hover:bg-gray-50 transition">Retry</button></div>

  const inputClass = "h-9 px-3 border border-[#0F6B3E]/20 rounded-lg outline-none focus:ring-2 focus:ring-[#1FAE5B] text-sm bg-white"
  const hasFilters = Boolean(search || platforms.length || types.length || rightsFilter.length || range !== "all")
  const toggle = (list: string[], value: string) => list.includes(value) ? list.filter(v => v !== value) : [...list, value]
  const clearAll = () => { setSearch(""); setPlatforms([]); setTypes([]); setRightsFilter([]); setRange("all"); setFrom(""); setTo("") }

  return (
    <SubscriptionGate isSubscribed={isSubscribed} status={subscriptionStatus} featureName="Content">
      <div className="flex flex-col gap-3 p-3 sm:p-4">
        {hasGivenUp && influencers.length > 0 && <StaleDataNotice message={error ?? ""} onRetry={refetch} />}

        <div className="flex flex-col lg:flex-row gap-4 items-start">
          <aside aria-label="Filters" className="w-full lg:w-60 flex-shrink-0 lg:sticky lg:top-4 bg-white border rounded-xl p-4 flex flex-col gap-4">
            <div className="relative">
              <IconSearch size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search creator..."
                aria-label="Search creator" className={`w-full pl-9 pr-3 ${inputClass}`} />
            </div>

            {platformOptions.length > 0 && (
              <FilterGroup title="Platform">
                {platformOptions.map(p => (
                  <FilterOption key={p} checked={platforms.includes(p)} onToggle={() => setPlatforms(l => toggle(l, p))}>
                    <PlatformIcon platform={p} size={14} />{p}
                  </FilterOption>
                ))}
              </FilterGroup>
            )}

            <FilterGroup title="Posted">
              {DATE_RANGES.map(([value, label]) => (
                <FilterOption key={value} radio checked={range === value} onToggle={() => setRange(value)}>
                  {label}
                </FilterOption>
              ))}
              {range === "custom" && (
                <div className="flex flex-col gap-2 pt-1">
                  <label className="flex flex-col gap-1 text-xs text-gray-500">From
                    <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} className={inputClass} />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-gray-500">To
                    <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} className={inputClass} />
                  </label>
                </div>
              )}
            </FilterGroup>

            <FilterGroup title="Usage rights">
              {RIGHTS.map(r => (
                <FilterOption key={r.value || "none"} checked={rightsFilter.includes(r.value)} onToggle={() => setRightsFilter(l => l.includes(r.value) ? l.filter(v => v !== r.value) : [...l, r.value])}>
                  {r.label}
                  <span className="ml-auto text-xs text-gray-400">{rows.filter(x => x.rights === r.value).length}</span>
                </FilterOption>
              ))}
            </FilterGroup>

            {typeOptions.length > 1 && (
              <FilterGroup title="Collab type">
                {typeOptions.map(t => (
                  <FilterOption key={t.value} checked={types.includes(t.value)} onToggle={() => setTypes(l => toggle(l, t.value))}>
                    {t.label}
                  </FilterOption>
                ))}
              </FilterGroup>
            )}

            {hasFilters && (
              <button onClick={clearAll} className="self-start text-xs text-gray-400 hover:text-red-500 transition flex items-center gap-1">
                <IconX size={12} /> Clear all
              </button>
            )}
          </aside>

          <div className="flex-1 min-w-0 w-full flex flex-col gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm text-gray-500 whitespace-nowrap">
                {filtered.length} of {rows.length} post{rows.length !== 1 ? "s" : ""}
              </span>
              <DataSyncStatus cacheKey={`/api/brand/${brandId}/closed`} />
            </div>
            <GalleryView rows={filtered} brandId={brandId} />
          </div>
        </div>
      </div>
    </SubscriptionGate>
  )
}

// ─── Shared bits ──────────────────────────────────────────────────────────────

function Thumb({ row, brandId, className }: { row: ContentRow; brandId: string; className: string }) {
  const fallback = `/api/content-thumbnail?url=${encodeURIComponent(row.postUrl)}&brandId=${encodeURIComponent(brandId)}`
  // Saved thumbnail first (a Drive one can lag a minute after upload), then the fallback route, then the placeholder.
  const [src, setSrc] = useState<string | null>(row.thumbnail ?? fallback)
  return !src
    ? <span className={`${className} bg-gray-100 flex items-center justify-center text-gray-300`}><IconPhoto size={20} /></span>
    : <img src={src} alt="" loading="lazy" onError={() => setSrc(src === fallback ? null : fallback)} className={`${className} object-cover bg-gray-100`} />
}

function Avatar({ inf, size = 32 }: { inf: ClosedInfluencer; size?: number }) {
  const style = { width: size, height: size }
  return inf.profileImageUrl
    ? <img src={inf.profileImageUrl} alt="" style={style} className="rounded-full object-cover flex-shrink-0" />
    : <div style={style} className="rounded-full flex-shrink-0 bg-[#1FAE5B]/15 flex items-center justify-center text-[#0F6B3E] font-semibold text-xs">{inf.influencer.charAt(0).toUpperCase()}</div>
}

function DriveLink({ url, label = "Drive" }: { url: string; label?: string }) {
  if (!url) return null
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
      className="inline-flex items-center gap-1 text-xs font-medium text-[#0F6B3E] hover:underline">
      <IconBrandGoogleDrive size={14} /> {label}
    </a>
  )
}

function Metrics({ row, className = "" }: { row: ContentRow; className?: string }) {
  return (
    <div className={`flex items-center gap-3 text-xs text-gray-600 tabular-nums ${className}`}>
      <span className="inline-flex items-center gap-1" title="Views"><IconEye size={14} className="text-gray-400" />{fmtNum(row.views)}</span>
      <span className="inline-flex items-center gap-1" title="Likes"><IconHeart size={14} className="text-gray-400" />{fmtNum(row.likes)}</span>
      <span className="inline-flex items-center gap-1" title="Comments"><IconMessageCircle size={14} className="text-gray-400" />{fmtNum(row.comments)}</span>
    </div>
  )
}

const EMPTY = <div className="bg-white border rounded-xl px-4 py-10 text-center text-sm text-gray-500">No posts found</div>

// ─── Gallery ──────────────────────────────────────────────────────────────────
// A wall of post cards, picture first — for scanning the content itself.

function GalleryView({ rows, brandId }: { rows: ContentRow[]; brandId: string }) {
  if (rows.length === 0) return EMPTY
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))" }}>
      {rows.map(r => (
        <div key={r.key} className="bg-white border rounded-xl overflow-hidden flex flex-col hover:shadow-md transition">
          <a href={r.postUrl} target="_blank" rel="noopener noreferrer" title={r.postUrl} className="relative block group">
            <Thumb row={r} brandId={brandId} className="w-full aspect-[4/5]" />
            <span className="absolute top-2 left-2 rounded-full bg-white/90 p-1 shadow-sm">
              <PlatformIcon platform={r.inf.platform} size={14} />
            </span>
            <span className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/30 transition">
              <span className="opacity-0 group-hover:opacity-100 transition inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-medium text-[#0F6B3E]">
                View post <IconExternalLink size={12} />
              </span>
            </span>
          </a>
          <div className="p-3 flex flex-col gap-2 flex-1">
            <Link href={`/dashboard/post-tracker?brandId=${encodeURIComponent(brandId)}&open=${encodeURIComponent(r.inf.id)}`}
              title={`Open ${r.inf.influencer}'s profile`} className="group/creator flex items-center gap-2 min-w-0 rounded-md -m-1 p-1 hover:bg-gray-50 transition">
              <Avatar inf={r.inf} size={28} />
              <div className="min-w-0">
                <div className="text-sm font-medium truncate group-hover/creator:underline">{r.inf.influencer}</div>
                <div className="text-xs text-[#0F6B3E] font-medium truncate">@{r.inf.handle}</div>
              </div>
            </Link>
            <Metrics row={r} />
            <div className="mt-auto flex items-center justify-between gap-2 pt-2 border-t border-gray-100">
              <span className="text-xs text-gray-500 whitespace-nowrap">{fmtDate(r.postedAt)}</span>
              <DriveLink url={r.driveLink} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <RightsBadge rights={r.rights} />
              <CampaignBadge type={r.inf.campaignType} collab={r.inf.collab} />
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}
