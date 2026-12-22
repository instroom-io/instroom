"use client"

// Post tab › Content received (UGC, INS-049): the creator's private upload
// link, the files and links received so far, and ways for the team to add
// files or a link by hand.

import { useCallback, useEffect, useState } from "react"
import { IconCopy, IconCheck, IconExternalLink, IconRefresh, IconTrash, IconLink, IconFile } from "@tabler/icons-react"
import { formatBytes, type ReceivedItem } from "@/lib/content-received"
import { FileUploader } from "./file-uploader"

type State = { uploadUrl: string; received: ReceivedItem[]; driveConnected: boolean }

export function ContentReceivedPanel({ brandId, brandInfluencerId, canEdit, onChanged }: {
  brandId: string
  brandInfluencerId: string
  canEdit: boolean
  /** Refresh the board after content arrives (progress / Content received). */
  onChanged?: () => void
}) {
  const api = `/api/brand/${brandId}/closed/${brandInfluencerId}/content-received`
  const [state, setState] = useState<State | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [showAdd, setShowAdd] = useState<"upload" | "link" | null>(null)
  const [linkUrl, setLinkUrl] = useState("")
  const [linkName, setLinkName] = useState("")
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const r = await fetch(api)
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || "Couldn't load content received.")
    return j as State
  }, [api])

  useEffect(() => {
    let cancelled = false
    load().then((s) => { if (!cancelled) setState(s) }).catch((e: Error) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [load])

  const refresh = async () => {
    try { setState(await load()); onChanged?.() } catch (e) { setError((e as Error).message) }
  }

  const post = async (body: object) => {
    setBusy(true)
    setError(null)
    try {
      const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || "Couldn't save.")
      return j
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!state) return
    await navigator.clipboard.writeText(state.uploadUrl).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const rotate = async () => {
    if (!confirm("Make a new upload link? The current link stops working, so send the new one to the creator.")) return
    try { const j = await post({ action: "rotate" }); setState((s) => (s ? { ...s, uploadUrl: j.uploadUrl } : s)) } catch (e) { setError((e as Error).message) }
  }

  const addLink = async () => {
    try {
      const j = await post({ action: "add-link", url: linkUrl, name: linkName })
      setState((s) => (s ? { ...s, received: j.received } : s))
      setLinkUrl(""); setLinkName(""); setShowAdd(null)
      onChanged?.()
    } catch (e) { setError((e as Error).message) }
  }

  const remove = async (item: ReceivedItem) => {
    if (!confirm(`Remove "${item.name}" from Content received? ${item.kind === "file" ? "The file stays in Google Drive." : ""}`)) return
    setBusy(true)
    try {
      const r = await fetch(`${api}?id=${encodeURIComponent(item.id)}`, { method: "DELETE" })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || "Couldn't remove it.")
      setState((s) => (s ? { ...s, received: j.received } : s))
      onChanged?.()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const btn = "inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-[11px] font-medium text-gray-700 hover:border-[#0F6B3E]/40 disabled:opacity-50"

  return (
    <div className="pfg">
      <div className="pfl">Content received</div>
      {!state && !error && <div className="text-[11px] text-gray-400">Loading…</div>}
      {error && <div className="text-[11px] text-red-600 mb-1.5">{error}</div>}
      {state && (
        <div className="space-y-2.5">
          {!state.driveConnected ? (
            <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-1.5">
              Connect Google Drive to give this creator an upload link. Their files go to a folder in your Drive.{" "}
              <a href={`/dashboard/settings/integrations?brandId=${encodeURIComponent(brandId)}`} className="font-semibold underline">Connect Drive</a>
            </div>
          ) : (
            <div>
              <div className="text-[11px] text-gray-500 mb-1">Send this private link to the creator. They can upload without signing in.</div>
              <div className="flex items-center gap-1.5">
                <input readOnly value={state.uploadUrl} className="pfi" style={{ fontSize: 11 }} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" onClick={copy} className={btn} title="Copy link">{copied ? <IconCheck size={12} /> : <IconCopy size={12} />}{copied ? "Copied" : "Copy"}</button>
                <a href={state.uploadUrl} target="_blank" rel="noopener noreferrer" className={btn} title="Open the upload page"><IconExternalLink size={12} /></a>
                {canEdit && <button type="button" onClick={rotate} disabled={busy} className={btn} title="Make a new link; the current one stops working"><IconRefresh size={12} /></button>}
              </div>
            </div>
          )}

          {state.received.length === 0 ? (
            <div className="text-[11px] text-gray-400">Nothing received yet.</div>
          ) : (
            <ul className="divide-y divide-gray-100 rounded-md border border-gray-200 bg-white">
              {state.received.slice().reverse().map((item) => (
                <li key={item.id} className="flex items-center gap-2 px-2.5 py-1.5">
                  {item.kind === "file" ? <IconFile size={13} className="text-gray-400 shrink-0" /> : <IconLink size={13} className="text-gray-400 shrink-0" />}
                  <a href={item.url} target="_blank" rel="noopener noreferrer" className="text-[11px] text-[#0F6B3E] hover:underline truncate flex-1" title={item.name}>{item.name}</a>
                  <span className="text-[10px] text-gray-400 shrink-0">
                    {[formatBytes(item.size), item.by === "creator" ? "from creator" : item.by, new Date(item.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })].filter(Boolean).join(" · ")}
                  </span>
                  {canEdit && (
                    <button type="button" onClick={() => remove(item)} disabled={busy} className="text-gray-300 hover:text-red-500 shrink-0" title="Remove from the list"><IconTrash size={12} /></button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {canEdit && (
            <div>
              <div className="flex gap-1.5">
                {state.driveConnected && <button type="button" className={btn} onClick={() => setShowAdd(showAdd === "upload" ? null : "upload")}>Upload files</button>}
                <button type="button" className={btn} onClick={() => setShowAdd(showAdd === "link" ? null : "link")}>Add a link</button>
              </div>
              {showAdd === "upload" && state.driveConnected && (
                <div className="mt-2">
                  <FileUploader
                    compact
                    startUrl={`/api/u/${encodeURIComponent(state.uploadUrl.split("/u/")[1] ?? "")}/start`}
                    complete={async (fileId) => {
                      const j = await post({ action: "complete-upload", fileId })
                      setState((s) => (s ? { ...s, received: j.received } : s))
                    }}
                    onUploaded={() => onChanged?.()}
                  />
                </div>
              )}
              {showAdd === "link" && (
                <div className="mt-2 space-y-1.5">
                  <input className="pfi" placeholder="https://drive.google.com/… or a WeTransfer link" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} />
                  <input className="pfi" placeholder="Name (optional), e.g. Final cut" value={linkName} onChange={(e) => setLinkName(e.target.value)} />
                  <button type="button" className={btn} disabled={busy || !linkUrl.trim()} onClick={addLink}>Add link</button>
                </div>
              )}
            </div>
          )}
          <button type="button" onClick={refresh} className="text-[10px] text-gray-400 hover:text-gray-600">Refresh</button>
        </div>
      )}
    </div>
  )
}
