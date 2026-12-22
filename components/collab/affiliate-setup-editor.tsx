"use client"

// Affiliate methods per platform (INS-045). Instagram, Facebook and YouTube
// share one block; TikTok has its own, where TikTok Shop excludes the rest.
// Nothing ticked is allowed: the block just warns that sales won't track.

import {
  NOTHING_TICKED_WARNING, SHARED_AFFILIATE_PLATFORMS, nothingTicked,
  type AffiliatePlatform, type AffiliateSetup, type CommissionType, type PlatformMethods,
} from "@/lib/affiliate-setup"

const NAMES: Record<AffiliatePlatform, string> = { instagram: "Instagram", facebook: "Facebook", youtube: "YouTube", tiktok: "TikTok" }
const NONE: PlatformMethods = { link: false, code: false, shop: false }

/** The setup for exactly the platforms picked on the deal. */
export function setupForPlatforms(setup: AffiliateSetup, platforms: string[]): AffiliateSetup {
  const out: AffiliateSetup = {}
  for (const p of platforms) {
    if (p === "tiktok" || (SHARED_AFFILIATE_PLATFORMS as string[]).includes(p)) {
      out[p as AffiliatePlatform] = setup[p as AffiliatePlatform] ?? NONE
    }
  }
  return out
}

function Tick({ label, checked, disabled, onChange, hint }: { label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className={`inline-flex items-center gap-1.5 text-xs ${disabled ? "text-gray-300 cursor-not-allowed" : "text-gray-700 cursor-pointer"}`} title={hint}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="accent-green-600" />
      {label}
    </label>
  )
}

export function AffiliateSetupEditor({ platforms, value, onChange }: {
  platforms: string[]
  value: AffiliateSetup
  onChange: (next: AffiliateSetup) => void
}) {
  const shared = SHARED_AFFILIATE_PLATFORMS.filter((p) => platforms.includes(p))
  const hasTiktok = platforms.includes("tiktok")
  const sharedMethods = shared.length ? value[shared[0]] ?? NONE : NONE
  const tiktok = value.tiktok ?? NONE

  const setShared = (patch: Partial<PlatformMethods>) => {
    const next = { ...value }
    for (const p of shared) next[p] = { ...sharedMethods, ...patch, shop: false }
    onChange(next)
  }
  const setTiktok = (patch: Partial<PlatformMethods>) => {
    const m = { ...tiktok, ...patch }
    onChange({ ...value, tiktok: m.shop ? { link: false, code: false, shop: true } : m })
  }

  if (!shared.length && !hasTiktok) {
    return <p className="text-[11px] text-gray-400 mt-2 pl-6">Pick the platforms above to choose how each one tracks sales.</p>
  }
  const block = "mt-2 ml-6 p-2.5 rounded-lg border bg-white"
  return (
    <div>
      {shared.length > 0 && (
        <div className={`${block} ${nothingTicked(sharedMethods) ? "border-[#F4B740]" : "border-gray-200"}`}>
          <p className="text-[11px] font-semibold text-gray-600 mb-1.5">{shared.map((p) => NAMES[p]).join(" · ")}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <Tick label="Affiliate Link" checked={sharedMethods.link} onChange={(v) => setShared({ link: v })} />
            <Tick label="Discount Code" checked={sharedMethods.code} onChange={(v) => setShared({ code: v })} />
          </div>
          {nothingTicked(sharedMethods) && <p className="text-[11px] text-[#7a5300] mt-1.5">{NOTHING_TICKED_WARNING}</p>}
        </div>
      )}
      {hasTiktok && (
        <div className={`${block} ${nothingTicked(tiktok) ? "border-[#F4B740]" : "border-gray-200"}`}>
          <p className="text-[11px] font-semibold text-gray-600 mb-1.5">TikTok</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <Tick label="Affiliate Link (in bio)" checked={tiktok.link} disabled={tiktok.shop} onChange={(v) => setTiktok({ link: v })} hint={tiktok.shop ? "Not with TikTok Shop" : undefined} />
            <Tick label="Discount Code" checked={tiktok.code} disabled={tiktok.shop} onChange={(v) => setTiktok({ code: v })} hint={tiktok.shop ? "Not with TikTok Shop" : undefined} />
            <Tick label="TikTok Shop product link" checked={tiktok.shop} onChange={(v) => setTiktok({ shop: v })} hint="Sales are tracked by TikTok Shop" />
          </div>
          {nothingTicked(tiktok) && <p className="text-[11px] text-[#7a5300] mt-1.5">{NOTHING_TICKED_WARNING}</p>}
        </div>
      )}
      <p className="text-[11px] text-gray-400 mt-1.5 ml-6">The link and code are typed once, in the Attribution tab, and used on every platform. They can be added after the move.</p>
    </div>
  )
}

/** Commission per sale: a percentage, or a fixed amount. */
export function CommissionInput({ type, onType, value, onChange, valid, symbol = "$" }: {
  type: CommissionType
  onType: (t: CommissionType) => void
  value: string
  onChange: (v: string) => void
  valid: boolean
  symbol?: string
}) {
  const seg = (t: CommissionType, label: string) => (
    <button
      type="button"
      onClick={() => onType(t)}
      aria-pressed={type === t}
      className={`px-2.5 h-9 text-xs font-semibold ${type === t ? "bg-green-50 text-green-700" : "bg-white text-gray-500 hover:text-gray-700"}`}
    >
      {label}
    </button>
  )
  return (
    <div>
      <p className="text-[11px] font-semibold text-gray-600 mb-1.5">Commission per sale</p>
      <div className="flex items-center gap-1.5">
        <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden divide-x divide-gray-200">
          {seg("percent", "%")}
          {seg("fixed", symbol)}
        </div>
        <div className={`flex-1 flex items-center gap-2 h-9 px-3 bg-white border rounded-lg ${valid ? "border-gray-200 focus-within:border-green-500" : "border-red-300"}`}>
          {type === "fixed" && <span className="text-xs font-semibold text-gray-400">{symbol}</span>}
          <input
            value={value}
            inputMode="decimal"
            placeholder={type === "fixed" ? "e.g. 5" : "e.g. 10"}
            onChange={(e) => onChange(e.target.value)}
            className="flex-1 min-w-0 text-xs text-gray-700 bg-transparent focus:outline-none"
          />
          {type === "percent" && <span className="text-xs font-semibold text-gray-400">%</span>}
        </div>
      </div>
      <p className={`text-[11px] mt-1.5 ${valid ? "text-gray-400" : "text-red-500"}`}>
        {valid ? "Optional. A fixed amount or a percentage of each sale." : type === "fixed" ? "Enter an amount above 0." : "Enter a percentage between 0 and 100."}
      </p>
    </div>
  )
}

/** Parses the commission field; null when blank, NaN when invalid. */
export function parseCommission(type: CommissionType, raw: string): number | null {
  const t = raw.trim()
  if (!t) return null
  const n = Number(t.replace(/[%$,\s]/g, ""))
  if (!Number.isFinite(n)) return NaN
  if (type === "fixed") return n > 0 ? n : NaN
  return n >= 0 && n <= 100 ? n : NaN
}
