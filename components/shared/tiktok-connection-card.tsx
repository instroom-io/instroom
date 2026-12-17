"use client"

// TikTok Display API connection for one influencer, shown in the profile
// drawer. The brand copies a link and sends it to the creator; once the
// creator signs in with TikTok, the card shows the verified account and lets
// the brand re-sync or disconnect. See lib/tiktok-display.ts.

import React, { useCallback, useEffect, useState } from "react"

type Status =
  | { configured: boolean; connected: false }
  | {
      configured: boolean
      connected: true
      username: string | null
      displayName: string | null
      avatarUrl: string | null
      lastSyncedAt: string | null
      needsReconnect: boolean
      lastError: string | null
    }

interface Props {
  brandId: string
  brandInfluencerId: string
  readOnly?: boolean
  onNotify?: (type: "success" | "error" | "info" | "warning", message: string) => void
  /** Called after a sync wrote new numbers onto the influencer. */
  onSynced?: () => void
}

const box: React.CSSProperties = { background: "#f9fafb", borderRadius: 10, padding: "10px 12px", border: "1px solid #f3f4f6", marginBottom: 14 }
const label: React.CSSProperties = { fontSize: 9, fontWeight: 600, color: "#9ca3af", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }
const btn: React.CSSProperties = { fontSize: 11, fontWeight: 600, padding: "5px 10px", borderRadius: 6, border: "1px solid #e5e7eb", background: "#fff", color: "#111827", cursor: "pointer" }

const errMessage = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong")

function timeAgo(iso: string | null) {
  if (!iso) return "never"
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 1) return "just now"
  if (mins < 60) return `${mins} min ago`
  const h = Math.round(mins / 60)
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`
}

export function TikTokConnectionCard({ brandId, brandInfluencerId, readOnly, onNotify, onSynced }: Props) {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState<"link" | "sync" | "disconnect" | null>(null)
  const qs = `brandId=${encodeURIComponent(brandId)}&brandInfluencerId=${encodeURIComponent(brandInfluencerId)}`

  const load = useCallback(async () => {
    const res = await fetch(`/api/tiktok/connection?${qs}`)
    if (res.ok) setStatus(await res.json())
  }, [qs])

  useEffect(() => { load() }, [load])

  const copyLink = async () => {
    setBusy("link")
    try {
      const res = await fetch("/api/tiktok/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId, brandInfluencerId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Couldn't create the link")
      await navigator.clipboard.writeText(data.url)
      onNotify?.("success", "Connect link copied. Send it to the creator (valid for 14 days).")
    } catch (e) {
      onNotify?.("error", errMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const sync = async () => {
    setBusy("sync")
    try {
      const res = await fetch(`/api/tiktok/connection?${qs}`, { method: "POST" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Sync failed")
      setStatus(data)
      onNotify?.("success", "Synced from TikTok")
      onSynced?.()
    } catch (e) {
      onNotify?.("error", errMessage(e))
      load()
    } finally {
      setBusy(null)
    }
  }

  const disconnect = async () => {
    if (!confirm("Disconnect this creator's TikTok? They'll need a new link to reconnect.")) return
    setBusy("disconnect")
    try {
      const res = await fetch(`/api/tiktok/connection?${qs}`, { method: "DELETE" })
      if (!res.ok) throw new Error("Couldn't disconnect")
      setStatus((s) => (s ? { configured: s.configured, connected: false } : s))
      onNotify?.("info", "TikTok disconnected")
    } catch (e) {
      onNotify?.("error", errMessage(e))
    } finally {
      setBusy(null)
    }
  }

  if (!status) return null

  return (
    <div style={box}>
      <div style={label}>TikTok connection</div>
      {status.connected ? (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            {status.avatarUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={status.avatarUrl} alt="" width={24} height={24} style={{ borderRadius: "50%" }} />
            )}
            <div style={{ fontSize: 12, minWidth: 0 }}>
              <div style={{ fontWeight: 600, color: "#111827" }}>
                @{status.username} <span style={{ color: "#1fae5b", fontWeight: 500 }}>· Verified via TikTok</span>
              </div>
              <div style={{ color: "#6b7280" }}>Last synced {timeAgo(status.lastSyncedAt)}</div>
            </div>
          </div>
          {(status.needsReconnect || status.lastError) && (
            <div style={{ fontSize: 11, color: "#991b1b", marginBottom: 8 }}>
              {status.needsReconnect ? "Authorization expired. Send the creator a new link." : status.lastError}
            </div>
          )}
          {!readOnly && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button type="button" style={btn} onClick={sync} disabled={!!busy}>{busy === "sync" ? "Syncing…" : "Sync now"}</button>
              {status.needsReconnect && (
                <button type="button" style={btn} onClick={copyLink} disabled={!!busy}>Copy new link</button>
              )}
              <button type="button" style={{ ...btn, color: "#991b1b" }} onClick={disconnect} disabled={!!busy}>
                {busy === "disconnect" ? "Disconnecting…" : "Disconnect"}
              </button>
            </div>
          )}
        </>
      ) : !status.configured ? (
        <div style={{ fontSize: 12, color: "#6b7280" }}>TikTok isn&apos;t set up on this server yet.</div>
      ) : (
        <>
          <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 8 }}>
            Not connected. Send the creator a link to sign in with TikTok for verified followers and video stats.
          </div>
          {!readOnly && (
            <button type="button" style={btn} onClick={copyLink} disabled={!!busy}>
              {busy === "link" ? "Creating link…" : "Copy connect link"}
            </button>
          )}
        </>
      )}
    </div>
  )
}
