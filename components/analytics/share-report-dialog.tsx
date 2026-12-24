"use client"

import { useEffect, useState } from "react"
import { IconCheck, IconCopy, IconLink, IconLoader2, IconTrash } from "@tabler/icons-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"

type Filters = { platform: string; niche: string; location: string; dateRange: string; dateFrom: string; dateTo: string }
type Link = { id: string; token: string; filters: Filters; created_at: string }

const DATE_LABELS: Record<string, string> = {
  all: "All time", "7": "Last 7 days", "30": "Last 30 days", "90": "Last 90 days", month: "This month",
}

export function describeShareFilters(f: Filters) {
  const parts = [
    f.dateRange === "custom" ? `${f.dateFrom || "…"} to ${f.dateTo || "…"}` : DATE_LABELS[f.dateRange] ?? f.dateRange,
  ]
  if (f.platform !== "all") parts.push(f.platform)
  if (f.niche !== "all") parts.push(f.niche)
  if (f.location !== "all") parts.push(f.location)
  return parts.join(" · ")
}

const shareUrl = (token: string) => `${window.location.origin}/r/${token}`

export function ShareReportButton({ brandId, filters, className }: { brandId: string; filters: Filters; className: string }) {
  const [open, setOpen] = useState(false)
  const [links, setLinks] = useState<Link[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setError(null)
    fetch(`/api/brand/${brandId}/share-links`)
      .then(async (r) => {
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || "Couldn't load links")
        setLinks(d.links)
      })
      .catch((e) => setError(e.message))
  }, [open, brandId])

  const copy = async (token: string) => {
    await navigator.clipboard.writeText(shareUrl(token)).catch(() => {})
    setCopied(token)
    setTimeout(() => setCopied(null), 2000)
  }

  const create = async () => {
    setBusy("create")
    setError(null)
    try {
      const r = await fetch(`/api/brand/${brandId}/share-links`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filters }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || "Couldn't create the link")
      setLinks((prev) => [d.link, ...(prev ?? [])])
      copy(d.link.token)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't create the link")
    } finally {
      setBusy(null)
    }
  }

  const revoke = async (id: string) => {
    if (!confirm("Turn off this link? Anyone who opens it will see that it was turned off.")) return
    setBusy(id)
    setError(null)
    try {
      const r = await fetch(`/api/brand/${brandId}/share-links/${id}`, { method: "DELETE" })
      if (!r.ok) throw new Error((await r.json()).error || "Couldn't turn off the link")
      setLinks((prev) => (prev ?? []).filter((l) => l.id !== id))
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't turn off the link")
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        <IconLink size={16} />
        Share link
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Share a live report</DialogTitle>
            <DialogDescription>
              Anyone with the link can view this workspace&apos;s Analytics, read-only, with live numbers. No login
              needed. Creator names and contact details are not shown.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm">
            <p className="text-xs text-gray-500">New link uses the current filters</p>
            <p className="font-medium text-gray-800">{describeShareFilters(filters)}</p>
          </div>

          <button
            type="button"
            onClick={create}
            disabled={busy === "create"}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#1FAE5B] px-4 text-sm font-medium text-white hover:bg-[#178a48] disabled:opacity-60"
          >
            {busy === "create" ? <IconLoader2 size={16} className="animate-spin" /> : <IconLink size={16} />}
            Create link and copy
          </button>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div>
            <p className="mb-2 text-sm font-medium text-gray-800">Active links</p>
            {links === null ? (
              <p className="text-sm text-gray-500">Loading…</p>
            ) : links.length === 0 ? (
              <p className="text-sm text-gray-500">No active links yet.</p>
            ) : (
              <ul className="max-h-64 space-y-2 overflow-y-auto">
                {links.map((l) => (
                  <li key={l.id} className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-gray-800">{describeShareFilters(l.filters)}</p>
                      <p className="text-xs text-gray-500">Made {new Date(l.created_at).toLocaleString()}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copy(l.token)}
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-gray-200 px-2.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                    >
                      {copied === l.token ? <IconCheck size={14} className="text-[#1FAE5B]" /> : <IconCopy size={14} />}
                      {copied === l.token ? "Copied" : "Copy"}
                    </button>
                    <button
                      type="button"
                      onClick={() => revoke(l.id)}
                      disabled={busy === l.id}
                      aria-label="Turn off link"
                      title="Turn off link"
                      className="inline-flex h-8 items-center rounded-md border border-gray-200 px-2 text-gray-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
                    >
                      {busy === l.id ? <IconLoader2 size={14} className="animate-spin" /> : <IconTrash size={14} />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
