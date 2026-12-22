"use client"

// Ad codes in the Post tab (INS-046): code, platform, "Valid for" and the
// date received. Instroom shows the expiry; the daily cron alerts the team
// 7 days before. Saved on its own button, separate from the post form.

import { useState } from "react"
import {
  AD_CODE_VALID_OPTIONS, ADS_OPTIONS, adCodeState, formatDay,
  type AdCode, type AdsPlatform, type AdsSetup,
} from "@/lib/ads-setup"

const NAMES: Record<AdsPlatform, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube" }
const today = () => new Date().toISOString().slice(0, 10)
const newId = () => Math.random().toString(36).slice(2, 10)

export function AdCodeStatus({ code }: { code: Pick<AdCode, "validDays" | "receivedAt"> }) {
  const st = adCodeState(code)
  if (st.kind === "unknown") return <span className="text-[11px] text-gray-400">Expiry unknown · set &quot;Valid for&quot; to get a reminder</span>
  if (st.kind === "expired") return <span className="text-[11px] font-semibold text-red-600">Expired {formatDay(st.expires)}</span>
  if (st.kind === "ending") return <span className="text-[11px] font-semibold text-[#7a5300]">Expires {formatDay(st.expires)} · in {st.daysLeft} day{st.daysLeft === 1 ? "" : "s"}</span>
  return <span className="text-[11px] text-gray-500">Expires {formatDay(st.expires)}</span>
}

export function AdCodesPanel({ ads, codes, canEdit, onSave }: {
  ads: AdsSetup
  codes: AdCode[]
  canEdit: boolean
  onSave: (next: AdCode[]) => Promise<boolean>
}) {
  // Platforms that use a code; if none is set yet, offer the code platforms.
  const codePlatforms = (Object.entries(ads) as [AdsPlatform, string][])
    .filter(([, m]) => m === "meta" || m === "spark").map(([p]) => p)
  const platforms: AdsPlatform[] = codePlatforms.length ? codePlatforms : ["instagram", "facebook", "tiktok"]
  const [drafts, setDrafts] = useState<AdCode[]>(codes)
  const [saving, setSaving] = useState(false)
  const dirty = JSON.stringify(drafts) !== JSON.stringify(codes)
  const invalid = drafts.some((d) => !d.code.trim() || !d.receivedAt)

  const set = (i: number, patch: Partial<AdCode>) => setDrafts((ds) => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)))
  const add = () => setDrafts((ds) => [...ds, { id: newId(), code: "", platform: platforms[0], validDays: 30, receivedAt: today() }])

  return (
    <div className="pfg">
      <div className="pfl">Ad codes</div>
      {drafts.length === 0 && <div className="text-[11px] text-gray-400 mb-1">No ad code yet.</div>}
      {drafts.map((d, i) => (
        <div key={d.id} style={{ border: "1px solid #f0f0ee", borderRadius: 10, padding: 10, marginTop: 6, background: "#fafaf9" }}>
          <div className="pfr">
            <div className="pfg"><div className="pfl">Code</div>
              <input className="pfi" value={d.code} disabled={!canEdit} onChange={(e) => set(i, { code: e.target.value })} placeholder={d.platform === "tiktok" ? "Spark Ads code" : "Partnership ad code"} />
            </div>
            <div className="pfg"><div className="pfl">Platform</div>
              <select className="pfi" value={d.platform} disabled={!canEdit} onChange={(e) => set(i, { platform: e.target.value as AdsPlatform })}>
                {(Object.keys(ADS_OPTIONS) as AdsPlatform[]).filter((p) => ADS_OPTIONS[p].some((o) => o.id !== "trybe")).map((p) => (
                  <option key={p} value={p}>{NAMES[p]} · {p === "tiktok" ? "Spark Ads" : "Meta partnership ad"}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="pfr">
            <div className="pfg"><div className="pfl">Valid for</div>
              <select className="pfi" value={d.validDays == null ? "" : String(d.validDays)} disabled={!canEdit} onChange={(e) => set(i, { validDays: e.target.value ? Number(e.target.value) : null })}>
                {AD_CODE_VALID_OPTIONS.map((o) => <option key={o.label} value={o.value == null ? "" : String(o.value)}>{o.label}</option>)}
              </select>
            </div>
            <div className="pfg"><div className="pfl">Date received</div>
              <input type="date" className="pfi" value={d.receivedAt} disabled={!canEdit} onChange={(e) => set(i, { receivedAt: e.target.value })} />
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 4 }}>
            <AdCodeStatus code={d} />
            {canEdit && (
              <button type="button" onClick={() => setDrafts((ds) => ds.filter((_, j) => j !== i))} style={{ fontSize: 11, color: "#b91c1c", background: "none", border: 0, cursor: "pointer" }}>
                Remove
              </button>
            )}
          </div>
        </div>
      ))}
      {canEdit && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
          <button type="button" className="pfi" style={{ width: "auto", padding: "4px 10px", cursor: "pointer" }} onClick={add}>+ Add ad code</button>
          {dirty && (
            <button
              type="button"
              className="pfi"
              disabled={saving || invalid}
              title={invalid ? "Each code needs the code and the date received" : undefined}
              style={{ width: "auto", padding: "4px 10px", cursor: saving || invalid ? "not-allowed" : "pointer", background: "#1FAE5B", color: "#fff", borderColor: "#1FAE5B", opacity: saving || invalid ? 0.5 : 1 }}
              onClick={async () => { setSaving(true); await onSave(drafts.map((d) => ({ ...d, code: d.code.trim() }))); setSaving(false) }}
            >
              {saving ? "Saving…" : "Save ad codes"}
            </button>
          )}
        </div>
      )}
      <div className="text-[10px] text-gray-400 mt-1">We alert the team 7 days before a code expires. An ad code doesn&apos;t grant usage rights.</div>
    </div>
  )
}
