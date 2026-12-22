"use client"

// Searchable currency picker (INS-044): USD and EUR, a divider, then every
// other currency A–Z. Type a code or a name to filter.

import { useEffect, useRef, useState } from "react"
import { IconChevronDown } from "@tabler/icons-react"
import { currencyFromPreference, currencyOptions, type CurrencyOption } from "@/lib/currencies"

export function CurrencyPicker({
  value, onChange, className = "",
}: {
  value: string
  onChange: (code: string) => void
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const { pinned, rest } = currencyOptions()

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false) } }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey, true)
    inputRef.current?.focus()
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey, true) }
  }, [open])

  const q = query.trim().toLowerCase()
  const match = (o: CurrencyOption) => !q || o.code.toLowerCase().includes(q) || o.name.toLowerCase().includes(q)
  const shownPinned = pinned.filter(match)
  const shownRest = rest.filter(match)

  const pick = (code: string) => { onChange(code); setOpen(false); setQuery("") }
  const row = (o: CurrencyOption) => (
    <button
      key={o.code}
      type="button"
      onClick={() => pick(o.code)}
      className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-xs rounded-md hover:bg-gray-50 ${o.code === value ? "bg-green-50 text-green-700" : "text-gray-700"}`}
    >
      <span className="w-9 font-semibold">{o.code}</span>
      <span className="truncate text-gray-500">{o.name}</span>
    </button>
  )

  return (
    <div ref={boxRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Currency"
        className="h-9 inline-flex items-center gap-1 px-2.5 text-xs font-semibold text-gray-700 bg-white border border-gray-200 rounded-lg hover:border-gray-300"
      >
        {value}
        <IconChevronDown size={13} className="text-gray-400" />
      </button>
      {open && (
        <div className="absolute z-[70] mt-1 left-0 w-64 bg-white border border-gray-200 rounded-xl shadow-lg p-1.5">
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                const first = shownPinned[0] ?? shownRest[0]
                if (first) pick(first.code)
              }
            }}
            placeholder="Search currency…"
            className="w-full h-8 px-2.5 mb-1 text-xs border border-gray-200 rounded-md focus:outline-none focus:border-green-500"
          />
          <div className="max-h-60 overflow-y-auto" role="listbox">
            {shownPinned.map(row)}
            {shownPinned.length > 0 && shownRest.length > 0 && <div className="my-1 border-t border-gray-100" role="separator" />}
            {shownRest.map(row)}
            {shownPinned.length + shownRest.length === 0 && <p className="px-2.5 py-2 text-xs text-gray-400">No currency matches “{query}”.</p>}
          </div>
        </div>
      )}
    </div>
  )
}

/** The workspace currency from Settings › Preferences; "USD" until loaded. */
export function useWorkspaceCurrency(): string | null {
  const [code, setCode] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    fetch("/api/settings/preferences")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive) return
        setCode(currencyFromPreference(d?.currency))
      })
      .catch(() => { if (alive) setCode("USD") })
    return () => { alive = false }
  }, [])
  return code
}
