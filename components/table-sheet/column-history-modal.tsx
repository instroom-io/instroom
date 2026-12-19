"use client"

// Column history for the Influencers List: who added, changed or removed a
// custom column, and when. Read from /api/brand/[brandId]/custom-fields/history.

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { IconHistory, IconX, IconLoader2 } from "@tabler/icons-react"
import { COLUMN_ACTIONS, describeColumnChange, type ColumnHistoryEntry } from "@/lib/column-history"

const ACTION_STYLE: Record<string, { label: string; cls: string }> = {
  [COLUMN_ACTIONS.added]: { label: "Added", cls: "bg-green-100 text-green-700" },
  [COLUMN_ACTIONS.updated]: { label: "Changed", cls: "bg-blue-100 text-blue-700" },
  [COLUMN_ACTIONS.removed]: { label: "Removed", cls: "bg-red-100 text-red-700" },
}

function formatWhen(iso: string) {
  const d = new Date(iso)
  return d.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
}

/** Mount only while open: each opening loads the latest history. */
export function ColumnHistoryModal({ brandId, onClose }: { brandId: string; onClose: () => void }) {
  const [entries, setEntries] = useState<ColumnHistoryEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/brand/${brandId}/custom-fields/history`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error || "Couldn't load the column history.")
        return j.entries as ColumnHistoryEntry[]
      })
      .then((e) => { if (!cancelled) setEntries(e) })
      .catch((e: Error) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [brandId])

  if (typeof document === "undefined") return null

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="bg-white rounded-xl shadow-xl w-[520px] max-w-[92vw] max-h-[80vh] flex flex-col">
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 border-b border-gray-100">
          <div className="flex items-start gap-2.5">
            <div className="p-1.5 bg-gray-100 rounded-full flex-shrink-0"><IconHistory size={18} className="text-gray-600" /></div>
            <div>
              <h3 className="text-sm font-semibold text-gray-900">Column history</h3>
              <p className="text-xs text-gray-500 mt-0.5">Who added, changed or removed a column in this list, and when.</p>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close"><IconX size={16} /></button>
        </div>
        <div className="overflow-y-auto px-5 py-3">
          {error ? (
            <p className="text-xs text-red-600 py-6 text-center">{error}</p>
          ) : entries === null ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-gray-500"><IconLoader2 size={14} className="animate-spin" /> Loading…</div>
          ) : entries.length === 0 ? (
            <p className="text-xs text-gray-500 py-8 text-center">No column changes yet. Adding, changing or removing a column will show here.</p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {entries.map((e) => {
                const style = ACTION_STYLE[e.action] ?? { label: "Changed", cls: "bg-gray-100 text-gray-700" }
                return (
                  <li key={e.id} className="py-2.5 flex items-start gap-2.5">
                    <span className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${style.cls}`}>{style.label}</span>
                    <div className="min-w-0">
                      <p className="text-xs text-gray-900">{describeColumnChange(e)}</p>
                      <p className="text-[11px] text-gray-500 mt-0.5">{e.by} · {formatWhen(e.at)}</p>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
