// ─── Affiliate add-on: methods per platform (INS-045) ────────────────────────
// Affiliate is ticked once; how sales are tracked is set per platform:
//   • Instagram, Facebook, YouTube: Affiliate link and/or Discount code
//   • TikTok: Affiliate link (in bio) and/or Discount code, OR a TikTok Shop
//     product link (TikTok Shop excludes the other two: those sales are
//     tracked by TikTok, not GoAffPro / Shopify)
// The link and code themselves are typed once, in the Attribution tab, and
// used on every platform. Nothing ticked on a platform is allowed: it only
// means that platform's posts won't track sales.
//
// Commission is a percentage (%) or a fixed amount per sale.
//
// Client-safe: no server imports.

import type { AffiliateMethod } from "@/lib/collab-types"

export type AffiliatePlatform = "instagram" | "facebook" | "youtube" | "tiktok"
export const AFFILIATE_PLATFORMS: AffiliatePlatform[] = ["instagram", "facebook", "youtube", "tiktok"]
/** Platforms that share one block in the pop-up. */
export const SHARED_AFFILIATE_PLATFORMS: AffiliatePlatform[] = ["instagram", "facebook", "youtube"]

export type PlatformMethods = { link: boolean; code: boolean; shop: boolean }
export type AffiliateSetup = Partial<Record<AffiliatePlatform, PlatformMethods>>

export const NOTHING_TICKED_WARNING = "Nothing ticked: this post won't track sales."

const isPlatform = (v: string): v is AffiliatePlatform => (AFFILIATE_PLATFORMS as string[]).includes(v)

/** Cleans a client value: TikTok Shop is TikTok-only and excludes link and code there. */
export function parseAffiliateSetup(raw: unknown): AffiliateSetup | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const out: AffiliateSetup = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!isPlatform(k) || !v || typeof v !== "object") continue
    const m = v as { link?: unknown; code?: unknown; shop?: unknown }
    const shop = k === "tiktok" && m.shop === true
    out[k] = { link: !shop && m.link === true, code: !shop && m.code === true, shop }
  }
  return Object.keys(out).length ? out : undefined
}

/** One method that stands for the whole setup, for older readers of `collab.affiliate`. */
export function primaryMethod(setup: AffiliateSetup | undefined): AffiliateMethod {
  const all = Object.values(setup ?? {})
  if (all.some((m) => m?.link)) return "link"
  if (all.some((m) => m?.code)) return "code"
  if (all.some((m) => m?.shop)) return "tiktok-shop"
  return "link"
}

/** The setup to start from: the saved one, else what an old single method meant. */
export function setupFromMethod(method: AffiliateMethod | null, platforms: string[]): AffiliateSetup {
  const out: AffiliateSetup = {}
  for (const p of platforms) {
    if (!isPlatform(p)) continue
    out[p] = method === "tiktok-shop"
      ? (p === "tiktok" ? { link: false, code: false, shop: true } : { link: true, code: false, shop: false })
      : { link: method !== "code", code: method === "code", shop: false }
  }
  return out
}

export const nothingTicked = (m: PlatformMethods | undefined) => !m || (!m.link && !m.code && !m.shop)

/** What's missing from the Attribution tab for the methods ticked. */
export function missingAttribution(
  setup: AffiliateSetup | undefined,
  attribution: { affiliateLink?: string | null; coupon?: string | null }
): { link: boolean; code: boolean } {
  const all = Object.values(setup ?? {})
  return {
    link: all.some((m) => m?.link) && !String(attribution.affiliateLink ?? "").trim(),
    code: all.some((m) => m?.code) && !String(attribution.coupon ?? "").trim(),
  }
}

/** "Instagram, YouTube: Link + Code · TikTok: TikTok Shop" */
export function affiliateSetupSummary(setup: AffiliateSetup | undefined): string {
  const label = (m: PlatformMethods) =>
    m.shop ? "TikTok Shop" : [m.link ? "Link" : null, m.code ? "Code" : null].filter(Boolean).join(" + ") || "nothing ticked"
  const names: Record<AffiliatePlatform, string> = { instagram: "Instagram", facebook: "Facebook", youtube: "YouTube", tiktok: "TikTok" }
  const groups = new Map<string, string[]>()
  for (const p of AFFILIATE_PLATFORMS) {
    const m = setup?.[p]
    if (!m) continue
    const k = label(m)
    groups.set(k, [...(groups.get(k) ?? []), names[p]])
  }
  return [...groups].map(([k, ps]) => `${ps.join(", ")}: ${k}`).join(" · ")
}

// ─── Commission: % or fixed amount per sale ──────────────────────────────────
export type CommissionType = "percent" | "fixed"

/** Stored next to the collab: product_details.commission = { type: "fixed", amount }. */
export function fixedCommissionOf(productDetails: unknown): number | null {
  const c = (productDetails as { commission?: { type?: unknown; amount?: unknown } } | null)?.commission
  const n = Number(c?.amount)
  return c?.type === "fixed" && Number.isFinite(n) && n > 0 ? n : null
}
