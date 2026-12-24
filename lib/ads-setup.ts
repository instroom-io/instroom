// ─── Ads add-on (INS-046) ─────────────────────────────────────────────────────
// The brand runs the creator's post as a paid ad. How, per platform:
//   • Instagram / Facebook: a Meta partnership ad code, or Trybe (no code:
//     Trybe runs the ads and pays the creator, nothing is owed in Instroom)
//   • TikTok: a Spark Ads code
//   • YouTube: not available
// Codes are logged in the Post tab with how long they're valid; Instroom
// works out the expiry and alerts the team 7 days before.
//
// An ad code does not grant usage rights. With usage rights = No the brand
// may only run the post as an ad while the creator's permission lasts, and
// nothing is saved to Drive (Drive saving is gated on usage rights already).
//
// Stored in product_details: collab.ads = { instagram: "meta", tiktok: "spark", … }
// and adCodes = [{ id, code, platform, validDays, receivedAt, alertedFor? }].
//
// Client-safe: no server imports.

export type AdsPlatform = "instagram" | "facebook" | "tiktok" | "youtube"
export type AdsMethod = "meta" | "trybe" | "spark"
export type AdsSetup = Partial<Record<AdsPlatform, AdsMethod>>

export const ADS_OPTIONS: Record<AdsPlatform, { id: AdsMethod; label: string }[]> = {
  instagram: [{ id: "meta", label: "Meta partnership ad code" }, { id: "trybe", label: "Trybe" }],
  facebook:  [{ id: "meta", label: "Meta partnership ad code" }, { id: "trybe", label: "Trybe" }],
  tiktok:    [{ id: "spark", label: "Spark Ads code" }],
  youtube:   [],
}

export const TRYBE_NOTE =
  "The creator joins the brand on Trybe, Trybe runs the ads and pays them a % of Meta ad spend. Nothing owed in Instroom."
export const ADS_ONLY_NOTE = "Ads only, while permission lasts"
export const ADS_ONLY_TIP =
  "Usage rights are No: the brand may run this post as an ad only while the creator's permission lasts. Nothing is saved to Drive."

const isPlatform = (v: string): v is AdsPlatform => v in ADS_OPTIONS
const methodLabel = (m: AdsMethod) => (m === "meta" ? "Meta partnership ad" : m === "spark" ? "Spark Ads" : "Trybe")

/** Cleans a client value: only the methods each platform allows. */
export function parseAdsSetup(raw: unknown): AdsSetup | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const out: AdsSetup = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!isPlatform(k)) continue
    if (ADS_OPTIONS[k].some((o) => o.id === v)) out[k] = v as AdsMethod
  }
  return Object.keys(out).length ? out : undefined
}

/** Ads ticked but no platform has a method yet. */
export const adsSetupEmpty = (s: AdsSetup | undefined) => !s || Object.keys(s).length === 0

/** Does any platform need a code (Meta or Spark)? */
export const adsNeedCode = (s: AdsSetup | undefined) => Object.values(s ?? {}).some((m) => m === "meta" || m === "spark")

/** "Instagram: Meta partnership ad · TikTok: Spark Ads" */
export function adsSummary(s: AdsSetup | undefined): string {
  const names: Record<AdsPlatform, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube" }
  return Object.entries(s ?? {}).map(([p, m]) => `${names[p as AdsPlatform]}: ${methodLabel(m as AdsMethod)}`).join(" · ")
}

// ─── Ad codes ────────────────────────────────────────────────────────────────
export const AD_CODE_VALID_OPTIONS: { value: number | null; label: string }[] = [
  { value: 7, label: "7 days" },
  { value: 30, label: "30 days" },
  { value: 60, label: "60 days" },
  { value: 180, label: "180 days" },
  { value: 365, label: "365 days" },
  { value: null, label: "Not sure" },
]
export const AD_CODE_ALERT_DAYS = 7
const DAY_MS = 86_400_000

export type AdCode = {
  id: string
  code: string
  platform: AdsPlatform
  /** null = Not sure. */
  validDays: number | null
  /** YYYY-MM-DD */
  receivedAt: string
  /** Expiry date already alerted (once per expiry). */
  alertedFor?: string
}

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
const VALID_DAYS = new Set(AD_CODE_VALID_OPTIONS.map((o) => o.value))

/** Cleans codes sent by a client. Returns null when one is invalid. */
export function parseAdCodes(raw: unknown, previous: AdCode[] = []): AdCode[] | null {
  if (!Array.isArray(raw) || raw.length > 50) return null
  const out: AdCode[] = []
  for (const r of raw as Record<string, unknown>[]) {
    const code = String(r?.code ?? "").trim().slice(0, 300)
    const platform = String(r?.platform ?? "")
    const validDays = r?.validDays == null ? null : Number(r.validDays)
    if (!code || !isPlatform(platform) || !VALID_DAYS.has(validDays) || !isDay(r?.receivedAt)) return null
    const id = typeof r?.id === "string" && r.id ? r.id.slice(0, 40) : Math.random().toString(36).slice(2, 10)
    const prev = previous.find((p) => p.id === id)
    const item: AdCode = { id, code, platform, validDays, receivedAt: r.receivedAt as string }
    // Keep "already alerted" only while the expiry is unchanged.
    if (prev?.alertedFor && expiryKey(prev) === expiryKey(item)) item.alertedFor = prev.alertedFor
    out.push(item)
  }
  return out
}

export function readAdCodes(productDetails: unknown): AdCode[] {
  const list = (productDetails as { adCodes?: unknown } | null)?.adCodes
  return Array.isArray(list) ? (list as AdCode[]).filter((c) => c && typeof c.code === "string") : []
}

export function adCodeExpiry(c: Pick<AdCode, "validDays" | "receivedAt">): Date | null {
  if (c.validDays == null || !isDay(c.receivedAt)) return null
  return new Date(Date.parse(c.receivedAt) + c.validDays * DAY_MS)
}
const expiryKey = (c: Pick<AdCode, "validDays" | "receivedAt">) => adCodeExpiry(c)?.toISOString().slice(0, 10) ?? null

export type AdCodeState =
  | { kind: "unknown" }
  | { kind: "active"; expires: Date; daysLeft: number }
  | { kind: "ending"; expires: Date; daysLeft: number }
  | { kind: "expired"; expires: Date }

export function adCodeState(c: Pick<AdCode, "validDays" | "receivedAt">, now: Date = new Date()): AdCodeState {
  const expires = adCodeExpiry(c)
  if (!expires) return { kind: "unknown" }
  const daysLeft = Math.ceil((expires.getTime() - now.getTime()) / DAY_MS)
  if (daysLeft < 0) return { kind: "expired", expires }
  return { kind: daysLeft <= AD_CODE_ALERT_DAYS ? "ending" : "active", expires, daysLeft }
}

export const formatDay = (d: Date) => d.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
