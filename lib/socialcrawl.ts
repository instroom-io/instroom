import "server-only"

// ─── SocialCrawl client for Influencer Discovery ─────────────────────────────
// Server-only. Creator search runs in the background on SocialCrawl's side:
// starting a search answers with a run, which we read until it completes.
// Docs: https://www.socialcrawl.dev/docs/prism/creators.md
//
// Required env var: SOCIALCRAWL_API_KEY, sent as the `x-api-key` header, never
// logged or returned. Billing is per creator found (~11 credits each with the
// default depth), so every search is capped by MAX_CREDITS.

const API_BASE = "https://www.socialcrawl.dev/v1"
const TIMEOUT_MS = 40_000

// shortcut: fixed page size and credit cap, upgrade to per-plan settings once pricing is decided.
export const RESULT_LIMIT = 6
const MAX_CREDITS = 80

/** Filters as the Discovery page sends them (all strings from form inputs). */
export interface DiscoveryFilters {
  p?: string // "Instagram" | "TikTok" | "YouTube" | "" (all)
  q?: string // keyword, niche or @username
  c?: string[] // lowercase ISO country codes, max 5
  min?: string
  max?: string
  rate?: string // minimum engagement rate in percent
  e?: boolean // has email
  v?: boolean // verified only
  days?: string
  views?: string
}

export interface DiscoveryCreator {
  id: string
  name: string
  handle: string
  platform: string
  avatarUrl: string
  url: string | null
  country: string
  countryName: string
  followers: number
  engagementRate: number | null // percent, one decimal
  avgViews: number | null // median views of recent posts
  hasEmail: boolean
  email: string | null
  verified: boolean
  tags: string
  bio: string
  lastPostAt: string | null
}

// Anything other than queued/running is final (completed, failed, stopped, ...).
export type RunStatus = string

export type SearchResult =
  | {
      ok: true
      runId: string
      status: RunStatus
      stoppedBecause: string | null
      creators: DiscoveryCreator[]
      creditsRemaining: number | null
    }
  | { ok: false; status: number; error: string }

const PLATFORMS: Record<string, string> = { Instagram: "instagram", TikTok: "tiktok", YouTube: "youtube" }
const PLATFORM_LABELS: Record<string, string> = { instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube" }

export function isSocialCrawlConfigured(): boolean {
  return Boolean(process.env.SOCIALCRAWL_API_KEY)
}

const num = (v: string | undefined) => {
  const n = Number(v)
  return v && Number.isFinite(n) && n >= 0 ? n : null
}

/** Maps page filters to SocialCrawl query params. Returns an error string for bad input. */
export function buildCreatorQuery(f: DiscoveryFilters): URLSearchParams | string {
  const q = (f.q ?? "").trim()
  if (!q) return "Enter a keyword, niche or @username."
  if (q.length > 100) return "Search text is too long."

  const platform = f.p ? PLATFORMS[f.p] : undefined
  if (f.p && !platform) return "Unknown platform."
  const params = new URLSearchParams({ limit: String(RESULT_LIMIT), max_credits: String(MAX_CREDITS) })

  if (q.startsWith("@")) {
    // Exact profile lookup: no search pages, only the profile(s) themselves.
    const handle = q.slice(1)
    if (!/^[A-Za-z0-9._]{1,64}$/.test(handle)) return "That @username is not valid."
    const targets = platform ? [platform] : Object.values(PLATFORMS)
    params.set("handles", targets.map((p) => `${p}:${handle}`).join(","))
    params.set("purpose", "creator")
    return params
  }

  params.set("keywords", q)
  params.set("platforms", platform ?? Object.values(PLATFORMS).join(","))

  const countries = (f.c ?? []).filter((c) => /^[a-z]{2}$/i.test(c)).slice(0, 5)
  if (countries.length) params.set("country", countries.join(",").toUpperCase())

  const min = num(f.min), max = num(f.max), rate = num(f.rate), days = num(f.days), views = num(f.views)
  if (min !== null) params.set("min_followers", String(min))
  if (max !== null) params.set("max_followers", String(max))
  if (rate !== null) params.set("min_engagement_rate", String(rate / 100)) // API takes a fraction
  if (days !== null) params.set("active_within_days", String(Math.round(days)))
  if (views !== null) params.set("min_avg_views", String(views))
  if (f.e) params.set("has_contact", "email")
  if (f.v) params.set("verified", "true")
  return params
}

const titleCase = (id: string) =>
  id.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")

/* eslint-disable @typescript-eslint/no-explicit-any -- provider payload */
export function mapCreator(item: any): DiscoveryCreator | null {
  const a = item?.account
  if (!a?.username) return null
  const m = a.metrics ?? {}
  const email =
    (a.contacts ?? []).find((c: any) => c?.kind === "email")?.value ?? a.ext?.public_email ?? null
  const niches: string[] = (item.judgments?.niche ?? []).map((n: any) => titleCase(String(n.id)))
  return {
    id: String(a.key ?? `${a.platform}:${a.username}`),
    name: a.display_name || a.username,
    handle: "@" + a.username,
    platform: PLATFORM_LABELS[a.platform] ?? a.platform,
    avatarUrl: a.avatar_url ?? "",
    url: a.url ?? null,
    country: (a.country?.value ?? "").toLowerCase(),
    countryName: a.country?.name ?? "",
    followers: Number(a.followers) || 0,
    engagementRate:
      typeof m.engagement_rate === "number" ? Math.round(m.engagement_rate * 1000) / 10 : null,
    avgViews: typeof m.median_views === "number" ? Math.round(m.median_views) : null,
    hasEmail: Boolean(email),
    email,
    verified: Boolean(a.verified),
    tags: niches.slice(0, 2).join(" • ") || "Creator",
    bio: a.bio ?? "",
    lastPostAt: a.activity?.last_post_at ?? null,
  }
}

function toResult(body: any): SearchResult {
  const status = body?.data?.run?.status as RunStatus | undefined
  const runId = body?.data?.run?.run_id
  if (!runId || !status) return { ok: false, status: 502, error: "Unexpected response from the search provider." }
  const creators = (body.data.items ?? [])
    .filter((it: any) => !it?.state || it.state === "kept")
    .map(mapCreator)
    .filter(Boolean) as DiscoveryCreator[]
  const stoppedBecause = body.data.run.stopped_because ?? null
  if (status !== "queued" && status !== "running" && status !== "completed") {
    console.warn("[socialcrawl] run ended", status, stoppedBecause ?? "", "creators", creators.length)
  }
  return { ok: true, runId, status, stoppedBecause, creators, creditsRemaining: body.credits_remaining ?? null }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

async function call(path: string): Promise<SearchResult> {
  const key = process.env.SOCIALCRAWL_API_KEY
  if (!key) return { ok: false, status: 503, error: "Discovery search is not configured (SOCIALCRAWL_API_KEY)." }
  try {
    const res = await fetch(API_BASE + path, {
      headers: { "x-api-key": key },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    })
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      const error =
        res.status === 402
          ? "Out of SocialCrawl credits. Top up to keep searching."
          : res.status === 429
            ? "Too many searches at once. Try again in a moment."
            : body?.error?.message ?? `Search failed (${res.status}).`
      console.warn("[socialcrawl]", res.status, body?.error?.type ?? "")
      return { ok: false, status: res.status === 402 ? 402 : 502, error }
    }
    return toResult(body)
  } catch (err) {
    console.warn("[socialcrawl] request failed:", err instanceof Error ? err.name : err)
    return { ok: false, status: 504, error: "The search provider did not answer. Try again." }
  }
}

export function startCreatorSearch(params: URLSearchParams): Promise<SearchResult> {
  return call("/prism/creators?" + params.toString())
}

/** Reads a run, waiting up to 20s on SocialCrawl's side for it to change. */
export function readCreatorRun(runId: string): Promise<SearchResult> {
  return call(`/prism/creators/runs/${encodeURIComponent(runId)}?wait_s=20&page_size=${RESULT_LIMIT}`)
}

export const isRunId = (id: string) => /^run_[A-Za-z0-9]{6,64}$/.test(id)
