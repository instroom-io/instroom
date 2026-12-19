"use client"

// Influencers List activity: who added, edited, approved / declined or deleted
// an influencer, and who changed the columns. Read from
// /api/brand/[brandId]/influencers/history, 50 at a time.

import { useCallback, useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { IconHistory, IconX, IconLoader2 } from "@tabler/icons-react"
import { ACTIVITY_FILTERS, type ActivityEntry, type ActivityKind } from "@/lib/influencer-activity"

const KIND_STYLE: Record<ActivityKind, { label: string; cls: string }> = {
  added: { label: "Added", cls: "bg-green-100 text-green-700" },
  edited: { label: "Edited", cls: "bg-blue-100 text-blue-700" },
  approval: { label: "Approval", cls: "bg-amber-100 text-amber-800" },
  deleted: { label: "Deleted", cls: "bg-red-100 text-red-700" },
  columns: { label: "Column", cls: "bg-purple-100 text-purple-700" },
}

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
}

type Page = { entries: ActivityEntry[]; nextBefore: string | null }

async function loadPage(brandId: string, type: string, before: string | null): Promise<Page> {
  const qs = new URLSearchParams({ type })
  if (before) qs.set("before", before)
  const r = await fetch(`/api/brand/${brandId}/influencers/history?${qs}`)
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || "Couldn't load the activity.")
  return { entries: j.entries ?? [], nextBefore: j.nextBefore ?? null }
}

/** Mount only while open: each opening loads the latest activity. */
export function ActivityModal({ brandId, onClose }: { brandId: string; onClose: () => void }) {
  const [type, setType] = useState<string>("all")
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null)
  const [nextBefore, setNextBefore] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    loadPage(brandId, type, null)
      .then((p) => { if (!cancelled) { setEntries(p.entries); setNextBefore(p.nextBefore); setError(null) } })
      .catch((e: Error) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [brandId, type])

  const pickType = (id: string) => {
    if (id === type) return
    setEntries(null)
    setError(null)
    setType(id)
  }

  const loadMore = useCallback(async () => {
    if (!nextBefore) return
    setLoadingMore(true)
    try {
      const p = await loadPage(brandId, type, nextBefore)
      setEntries((prev) => [...(prev ?? []), ...p.entries])
      setNextBefore(p.nextBefore)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoadingMore(false)
    }
  }, [brandId, type, nextBefore])

  if (typeof document === "undefined") return null

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="bg-white rounded-xl shadow-xl w-[600px] max-w-[94vw] max-h-[82vh] flex flex-col">
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 border-b border-gray-100">
          <div className="flex items-start gap-2.5">
            <div className="p-1.5 bg-gray-100 rounded-full flex-shrink-0"><IconHistory size={18} className="text-gray-600" /></div>
            <div>
              <h3 className="text-sm font-semibold text-gray-900">Influencers List activity</h3>
              <p className="text-xs text-gray-500 mt-0.5">Who added, edited, approved, declined or deleted influencers, and changed columns.</p>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close"><IconX size={16} /></button>
        </div>
        <div className="flex flex-wrap gap-1.5 px-5 py-2.5 border-b border-gray-100">
          {ACTIVITY_FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => pickType(f.id)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${type === f.id ? "bg-[#0F6B3E] text-white border-[#0F6B3E]" : "bg-white text-gray-600 border-gray-200 hover:border-gray-300"}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="overflow-y-auto px-5 py-2">
          {error && entries === null ? (
            <p className="text-xs text-red-600 py-6 text-center">{error}</p>
          ) : entries === null ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-gray-500"><IconLoader2 size={14} className="animate-spin" /> Loading…</div>
          ) : entries.length === 0 ? (
            <p className="text-xs text-gray-500 py-8 text-center">No activity here yet.</p>
          ) : (
            <>
              <ul className="divide-y divide-gray-100">
                {entries.map((e) => {
                  const style = KIND_STYLE[e.kind]
                  return (
                    <li key={e.id} className="py-2.5 flex items-start gap-2.5">
                      <span className={`mt-0.5 shrink-0 w-[58px] text-center rounded px-1.5 py-0.5 text-[10px] font-semibold ${style.cls}`}>{style.label}</span>
                      <div className="min-w-0">
                        <p className="text-xs text-gray-900 break-words">{e.text}</p>
                        <p className="text-[11px] text-gray-500 mt-0.5">{e.by} · {formatWhen(e.at)}</p>
                      </div>
                    </li>
                  )
                })}
              </ul>
              {error && <p className="text-xs text-red-600 py-2 text-center">{error}</p>}
              {nextBefore && (
                <div className="py-3 text-center">
                  <button onClick={loadMore} disabled={loadingMore} className="text-xs font-medium text-[#0F6B3E] hover:underline disabled:opacity-50">
                    {loadingMore ? "Loading…" : "Load more"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
