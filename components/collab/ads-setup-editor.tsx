"use client"

// Ads add-on per platform (INS-046): Instagram / Facebook pick a Meta
// partnership ad code or Trybe, TikTok uses a Spark Ads code, YouTube has none.

import { ADS_ONLY_NOTE, ADS_ONLY_TIP, ADS_OPTIONS, TRYBE_NOTE, type AdsPlatform, type AdsSetup } from "@/lib/ads-setup"

const NAMES: Record<AdsPlatform, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube" }
const ORDER: AdsPlatform[] = ["instagram", "facebook", "tiktok", "youtube"]

/** The setup for the deal's platforms; TikTok has only Spark, so it's set. */
export function adsForPlatforms(setup: AdsSetup, platforms: string[]): AdsSetup {
  const out: AdsSetup = {}
  for (const p of ORDER) {
    if (!platforms.includes(p)) continue
    if (p === "tiktok") out.tiktok = "spark"
    else if (setup[p] && ADS_OPTIONS[p].some((o) => o.id === setup[p])) out[p] = setup[p]
  }
  return out
}

export function AdsSetupEditor({ platforms, value, onChange, usageRightsNo }: {
  platforms: string[]
  value: AdsSetup
  onChange: (next: AdsSetup) => void
  /** Usage rights answered No: ads only while permission lasts. */
  usageRightsNo?: boolean
}) {
  const shown = ORDER.filter((p) => platforms.includes(p))
  if (!shown.length) return <p className="text-[11px] text-gray-400 mt-2 pl-6">Pick the platforms above to choose how each one runs the ad.</p>
  const trybe = Object.values(value).includes("trybe")
  return (
    <div className="mt-2 ml-6 flex flex-col gap-1.5">
      {shown.map((p) => (
        <div key={p} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-2 rounded-lg border border-gray-200 bg-white">
          <span className="w-20 text-[11px] font-semibold text-gray-600">{NAMES[p]}</span>
          {ADS_OPTIONS[p].length === 0 ? (
            <span className="text-[11px] text-gray-400">Not available</span>
          ) : ADS_OPTIONS[p].length === 1 ? (
            <span className="text-xs text-gray-700">{ADS_OPTIONS[p][0].label}</span>
          ) : (
            ADS_OPTIONS[p].map((o) => (
              <label key={o.id} className="inline-flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                <input
                  type="radio"
                  name={`ads-${p}`}
                  checked={value[p] === o.id}
                  onChange={() => onChange({ ...value, [p]: o.id })}
                  className="accent-green-600"
                />
                {o.label}{o.id === "trybe" ? " (no code needed)" : ""}
              </label>
            ))
          )}
        </div>
      ))}
      {trybe && <p className="text-[11px] text-gray-500">{TRYBE_NOTE}</p>}
      <p className="text-[11px] text-gray-400">Codes are added in the Post tab with how long they&apos;re valid. We alert you 7 days before one expires. An ad code doesn&apos;t grant usage rights.</p>
      {usageRightsNo && (
        <p className="text-[11px] font-medium text-[#7a5300]" title={ADS_ONLY_TIP}>{ADS_ONLY_NOTE}: usage rights are No, so nothing is saved to Drive.</p>
      )}
    </div>
  )
}
