"use client"

// Influencers List activity drawer: who added, edited, approved / declined or
// deleted an influencer, and who changed the columns. Filter by type and by a
// date-time range. Read from /api/brand/[brandId]/influencers/history, 50 at a time.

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

/** A datetime-local value ("2026-12-19T14:30") in the viewer's time zone, as ISO. */
function localToIso(v: string): string | null {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

type Filters = { type: string; from: string; to: string }
type Page = { entries: ActivityEntry[]; nextBefore: string | null }

async function loadPage(brandId: string, f: Filters, before: string | null): Promise<Page> {
  const qs = new URLSearchParams({ type: f.type })
  const from = localToIso(f.from)
  const to = localToIso(f.to)
  if (from) qs.set("from", from)
  if (to) qs.set("to", to)
  if (before) qs.set("before", before)
  const r = await fetch(`/api/brand/${brandId}/influencers/history?${qs}`)
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || "Couldn't load the activity.")
  return { entries: j.entries ?? [], nextBefore: j.nextBefore ?? null }
}

const NO_FILTERS: Filters = { type: "all", from: "", to: "" }

/** Mount only while open: each opening loads the latest activity. */
export function ActivityDrawer({ brandId, onClose }: { brandId: string; onClose: () => void }) {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null)
  const [nextBefore, setNextBefore] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const rangeInvalid = !!filters.from && !!filters.to && filters.from > filters.to

  useEffect(() => {
    if (rangeInvalid) return
    let cancelled = false
    loadPage(brandId, filters, null)
      .then((p) => { if (!cancelled) { setEntries(p.entries); setNextBefore(p.nextBefore); setError(null) } })
      .catch((e: Error) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [brandId, filters, rangeInvalid])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const update = (patch: Partial<Filters>) => {
    setEntries(null)
    setError(null)
    setFilters((f) => ({ ...f, ...patch }))
  }

  const loadMore = useCallback(async () => {
    if (!nextBefore) return
    setLoadingMore(true)
    try {
      const p = await loadPage(brandId, filters, nextBefore)
      setEntries((prev) => [...(prev ?? []), ...p.entries])
      setNextBefore(p.nextBefore)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoadingMore(false)
    }
  }, [brandId, filters, nextBefore])

  if (typeof document === "undefined") return null

  const filtered = filters.type !== "all" || filters.from || filters.to
  const inputCls = "w-full h-8 px-2 text-xs border border-gray-200 rounded-md bg-white text-gray-700 focus:outline-none focus:border-[#0F6B3E]/50"

  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/30" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="h-full w-[720px] max-w-[100vw] bg-white shadow-2xl flex flex-col animate-in slide-in-from-right duration-200" role="dialog" aria-label="Influencers List activity">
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

        <div className="px-5 py-3 border-b border-gray-100 space-y-2.5">
          {/* One line on wider screens: Activity · From · To. Stacks on a phone. */}
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.3fr)] gap-2">
            <label className="block">
              <span className="block text-[11px] font-medium text-gray-500 mb-1">Activity</span>
              <select value={filters.type} onChange={(e) => update({ type: e.target.value })} className={inputCls}>
                {ACTIVITY_FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-gray-500 mb-1">From</span>
              <input type="datetime-local" value={filters.from} max={filters.to || undefined} onChange={(e) => update({ from: e.target.value })} className={inputCls} />
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-gray-500 mb-1">To</span>
              <input type="datetime-local" value={filters.to} min={filters.from || undefined} onChange={(e) => update({ to: e.target.value })} className={inputCls} />
            </label>
          </div>
          {rangeInvalid && <p className="text-[11px] text-red-600">&ldquo;From&rdquo; must be before &ldquo;To&rdquo;.</p>}
          {filtered && (
            <button onClick={() => update(NO_FILTERS)} className="text-[11px] font-medium text-[#0F6B3E] hover:underline">Clear filters</button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-2">
          {rangeInvalid ? null : error && entries === null ? (
            <p className="text-xs text-red-600 py-6 text-center">{error}</p>
          ) : entries === null ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-gray-500"><IconLoader2 size={14} className="animate-spin" /> Loading…</div>
          ) : entries.length === 0 ? (
            <p className="text-xs text-gray-500 py-8 text-center">{filtered ? "No activity matches these filters." : "No activity yet."}</p>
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
      </aside>
    </div>,
    document.body
  )
}
