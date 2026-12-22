"use client"

import { useState, useEffect } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { getCachedHistory, loadHistory, prefetchHistory } from "@/lib/activity-history"
import { invalidateInfluencerDerivedCaches } from "@/lib/cache-invalidation"
import { fmtAvg, avgsMissing, AVG_MISSING_NOTE } from "@/lib/avg-metrics"
import { useMissingAverages } from "@/hooks/useMissingAverages"

// ─── Types (mirrors what BrandPartnersPage passes) ────────────────────────────

interface MonthlyRow {
  month: string
  rev: number
  clicks: number
  sales: number
}

interface SidebarPartner {
  id: string
  influencer_id: string
  handle: string
  firstName: string
  lastName: string
  plat: string
  niche: string
  gend: string
  loc: string
  email: string | null
  bio: string | null
  profile_image_url: string | null
  social_link: string | null
  tier: string
  tierOverride: string | null
  stage: number
  contact_status: string
  content_posted: boolean
  post_url: string | null
  notes: string | null
  agreed_rate: number | null
  internal_rating: number | null
  campaign_id: string | null
  fol: number
  follower_count: number
  eng: number
  engagement_rate: number
  avgV: number
  avg_likes: number
  avg_comments: number
  avg_views: number
  likes_count: number
  comments_count: number
  engagement_count: number
  clicks: number
  cvr: number
  sales: number
  aov: number
  rev: number
  gmv: number
  totalSpend: number
  prodCost: number
  feesPaid: number
  commPaid: number
  roas_val: number
  defComm: number
  affiliate_id: string | null
  ref_code: string | null
  coupon: string | null
  spark_ads: string | null
  affiliate_link: string | null
  brandId?: string
  brandInfluencerId?: string
  monthly: MonthlyRow[]   // always an array — BrandPartnersPage sets [] as default
  added: Date
  [key: string]: any
}

interface SidebarCampaign {
  id: string
  name: string
  status: string
  partners?: { pid: string }[]
  [key: string]: any
}

interface Props {
  partner: SidebarPartner
  campaigns: SidebarCampaign[]
  allPartners: SidebarPartner[]
  onClose: () => void
}

// ─── Activity log types (History tab) ─────────────────────────────────────────
interface ActivityLog {
  id: string
  action: string
  label: string
  details: Record<string, unknown>
  created_at: string
  user: {
    id: string
    name: string | null
    image: string | null
    initials: string
  } | null
}

const ACTION_COLORS: Record<string, { bg: string; color: string }> = {
  "influencer.added":            { bg: "#dcfce7", color: "#166534" },
  "influencer.removed":          { bg: "#fee2e2", color: "#991b1b" },
  "influencer.approval_changed": { bg: "#f3e8ff", color: "#6b21a8" },
  "pipeline.stage_changed":      { bg: "#dbeafe", color: "#1e40af" },
  "pipeline.status_changed":     { bg: "#fef9c3", color: "#854d0e" },
  "posttracker.stage_changed":   { bg: "#ccfbf1", color: "#0f766e" },
  "influencer.submitted":        { bg: "#ffedd5", color: "#9a3412" },
}

function formatActivityDate(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit",
  })
}

function formatActivityDetails(action: string, details: Record<string, unknown>): string {
  switch (action) {
    case "pipeline.stage_changed":
      return `Stage ${details.from} → ${details.to}`
    case "pipeline.status_changed":
      if (details.ni_reason) return `${details.from} → ${details.to} · "${details.ni_reason}"`
      return `${details.from} → ${details.to}`
    case "influencer.approval_changed":
      return `${details.from ?? "—"} → ${details.to}${details.notes ? ` · "${details.notes}"` : ""}`
    case "influencer.added":
      return `via ${details.method ?? "manual"}${details.platform ? ` on ${details.platform}` : ""}`
    case "posttracker.stage_changed":
    case "posttracker.auto_no_post":
    case "posttracker.no_post_lost":
    case "posttracker.deal_changed":
    case "influencer.collab_type_migrated":
    case "influencer.addon_added":
    case "influencer.affiliate_added":
    case "influencer.usage_rights_changed":
    case "influencer.usage_rights_period_changed":
      // Completed early (INS-037) carries why, e.g. "Accepted with 2 of 3: …".
      return `${details.from} → ${details.to}${details.reason ? ` · ${details.reason}` : ""}`
    case "influencer.updated": {
      const fields = details.fields as string[] | undefined
      return fields?.length ? `Updated ${fields.length} field${fields.length > 1 ? "s" : ""}` : ""
    }
    default:
      return ""
  }
}

function HistoryTab({ brandId, biId }: { brandId?: string; biId?: string }) {
  // Cached copy first (an earlier open, or the drawer's prefetch), refreshed
  // in the background — see lib/activity-history.
  const key = `${brandId}/${biId}`
  const cachedLogs = getCachedHistory<ActivityLog>(brandId, biId)
  const [result, setResult] = useState<{ key: string; logs: ActivityLog[] | null; error: boolean } | null>(null)

  useEffect(() => {
    if (!brandId || !biId) return
    let cancelled = false
    loadHistory<ActivityLog>(brandId, biId)
      .then(l => { if (!cancelled) setResult({ key, logs: l, error: false }) })
      .catch(err => {
        if (cancelled) return
        console.error("[HistoryTab]", err)
        setResult({ key, logs: null, error: true })
      })
    return () => { cancelled = true }
  }, [brandId, biId, key])

  const fresh = result?.key === key ? result : null
  const logs: ActivityLog[] = fresh?.logs ?? cachedLogs ?? []
  const loading = !fresh && !cachedLogs
  const error = fresh?.error && !cachedLogs ? "Failed to load history" : null

  if (!brandId || !biId) return (
    <div style={{ textAlign: "center", padding: "40px 20px", color: "#9ca3af", fontSize: 12 }}>
      No activity tracking context available
    </div>
  )
  if (loading) return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: "4px 0" }} aria-busy="true" aria-label="Loading history">
      {[0, 1, 2].map(i => (
        <div key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          <Skeleton className="h-7 w-7 shrink-0 rounded-full bg-gray-100" />
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
            <Skeleton className="h-3 w-2/3 bg-gray-100" />
            <Skeleton className="h-2.5 w-1/3 bg-gray-100" />
          </div>
        </div>
      ))}
    </div>
  )
  if (error) return (
    <div style={{ textAlign: "center", padding: "48px 20px" }}>
      <div style={{ fontSize: 13, color: "#ef4444", marginBottom: 4 }}>{error}</div>
    </div>
  )
  if (logs.length === 0) return (
    <div style={{ textAlign: "center", padding: "48px 20px" }}>
      <div style={{ fontSize: 28, marginBottom: 10, opacity: 0.2 }}>🕐</div>
      <div style={{ fontSize: 13, fontWeight: 600, color: "#6b7280", marginBottom: 6 }}>No activity yet</div>
      <div style={{ fontSize: 11, color: "#d1d5db", maxWidth: 220, margin: "0 auto" }}>
        Actions like adding, approving, or moving this influencer will appear here
      </div>
    </div>
  )

  return (
    <div style={{ position: "relative" }}>
      <div style={{ position: "absolute", left: 19, top: 8, bottom: 8, width: 1, background: "#f3f4f6" }} />
      <div style={{ display: "flex", flexDirection: "column" }}>
        {logs.map(log => {
          const colorScheme = ACTION_COLORS[log.action] ?? { bg: "#f3f4f6", color: "#374151" }
          const detail = formatActivityDetails(log.action, log.details)
          return (
            <div key={log.id} style={{ display: "flex", gap: 14, paddingBottom: 22, position: "relative" }}>
              <div style={{ flexShrink: 0, zIndex: 1 }}>
                {log.user?.image ? (
                  <img src={log.user.image} alt={log.user.name ?? ""} style={{ width: 38, height: 38, borderRadius: "50%", objectFit: "cover", border: "2px solid #f0fdf4" }} />
                ) : (
                  <div style={{ width: 38, height: 38, borderRadius: "50%", background: "#dcfce7", border: "2px solid #f0fdf4", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: "#1fae5b" }}>
                    {log.user?.initials ?? "?"}
                  </div>
                )}
              </div>
              <div style={{ flex: 1, minWidth: 0, paddingTop: 2 }}>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "#111827" }}>{log.user?.name ?? "Unknown user"}</span>
                    <span style={{ fontSize: 10, fontWeight: 600, padding: "2px 8px", borderRadius: 20, background: colorScheme.bg, color: colorScheme.color }}>
                      {log.label}
                    </span>
                  </div>
                  <span style={{ fontSize: 10, color: "#9ca3af", whiteSpace: "nowrap", flexShrink: 0 }}>
                    {formatActivityDate(log.created_at)}
                  </span>
                </div>
                {detail && (
                  <div style={{ fontSize: 11, color: "#6b7280", background: "#f9fafb", borderRadius: 8, padding: "5px 10px", display: "inline-block", marginTop: 2 }}>
                    {detail}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function formatMoney(v: number) { return "$" + Math.round(v || 0).toLocaleString() }
function formatROAS(rev: number, spend: number) { return spend > 0 ? (rev / spend).toFixed(1) + "x" : "—" }

function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—"
  const num = Number(n)
  if (isNaN(num)) return "—"
  if (num >= 1_000_000) return (num / 1_000_000).toFixed(1) + "M"
  if (num >= 1_000) return (num / 1_000).toFixed(1) + "K"
  return String(num)
}

const STATUS_LABELS: Record<string, string> = {
  not_contacted: "Not Contacted",
  contacted:     "Contacted",
  interested:    "Interested",
  agreed:        "Agreed",
}

const STATUS_COLORS: Record<string, { bg: string; color: string }> = {
  not_contacted: { bg: "#f0f0f0", color: "#888" },
  contacted:     { bg: "#fff8e1", color: "#854F0B" },
  interested:    { bg: "#e6f1fb", color: "#185FA5" },
  agreed:        { bg: "#e6f9ee", color: "#0F6B3E" },
}

// ─── Main Component ───────────────────────────────────────────────────────────
export default function InfluencerProfileSidebar({ partner, campaigns, onClose }: Props) {
  const [profileTab, setProfileTab] = useState(0)
  // Load History in the background as the drawer opens, so it is ready when clicked.
  useEffect(() => { prefetchHistory(partner.brandId, partner.brandInfluencerId) }, [partner.brandId, partner.brandInfluencerId])

  // Notes — BrandInfluencer.notes, saved through the same pipeline route the
  // Pipeline drawer uses. savedNotes is what Cancel restores.
  const [notesValue, setNotesValue] = useState(partner.notes ?? "")
  const [savedNotes, setSavedNotes] = useState(partner.notes ?? "")
  const [notesSaveState, setNotesSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle")
  const handleNotesSave = async () => {
    if (!partner.brandId || !partner.brandInfluencerId) return
    setNotesSaveState("saving")
    try {
      const res = await fetch(`/api/brand/${partner.brandId}/pipeline/${partner.brandInfluencerId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: notesValue }),
      })
      if (!res.ok) throw new Error("Failed to update")
      setSavedNotes(notesValue)
      setNotesSaveState("saved")
      // Brand Partners, Pipeline and Post Tracker all read this column.
      invalidateInfluencerDerivedCaches(partner.brandId)
    } catch {
      setNotesSaveState("error")
    } finally {
      setTimeout(() => setNotesSaveState("idle"), 3000)
    }
  }

  const [orderData, setOrderData] = useState({
    firstName: partner.firstName, lastName: partner.lastName, contactNumber: "",
    productName: "", orderNumber: "",
    discountCode: partner.coupon || partner.ref_code || "CODE" + partner.firstName.toUpperCase(),
    affiliateLink: partner.affiliate_link || "https://instroom.io/ref/" + partner.firstName.toLowerCase(),
    sparkAds: partner.spark_ads || "",
    shippingAddress: "", trackingLink: "",
  })
  const [attributionSaveState, setAttributionSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle")
  const [attributionSaveMessage, setAttributionSaveMessage] = useState<string | null>(null)

  const handleAttributionSave = async () => {
    if (!partner.brandId || !partner.brandInfluencerId) return
    setAttributionSaveState("saving")
    setAttributionSaveMessage(null)
    try {
      const res = await fetch(`/api/brand/${partner.brandId}/attribution/${partner.brandInfluencerId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          coupon: orderData.discountCode || null,
          affiliateLink: orderData.affiliateLink || null,
          sparkAds: orderData.sparkAds || null,
        }),
      })
      if (!res.ok) throw new Error("Failed to save")
      const json = await res.json()
      setAttributionSaveState("saved")
      if (json.goAffPro?.synced === false && json.goAffPro?.reason) {
        setAttributionSaveMessage(`Saved — GoAffPro sync skipped: ${json.goAffPro.reason}`)
      } else if (json.goAffPro?.synced) {
        setAttributionSaveMessage("Saved and synced to GoAffPro")
      }
    } catch {
      setAttributionSaveState("error")
      setAttributionSaveMessage("Failed to save")
    } finally {
      setTimeout(() => setAttributionSaveState("idle"), 3000)
    }
  }
  const [postData, setPostData] = useState({
    postLink: partner.post_url || "",
    likes: partner.likes_count ? String(partner.likes_count) : "",
    sales: "",
    driveLink: "",
    comments: partner.comments_count ? String(partner.comments_count) : "",
    amount: "",
    usageRights: "",
    views: "",
    clicks: partner.clicks ? String(partner.clicks) : "",
  })

  const postCVR = postData.clicks && parseFloat(postData.clicks) > 0
    ? ((parseFloat(postData.sales || "0") / parseFloat(postData.clicks)) * 100).toFixed(2) + "%" : ""

  const bestMonth = partner.monthly.length > 0
    ? partner.monthly.reduce((a, x) => (x.rev > a.rev ? x : a), partner.monthly[0])
    : null
  const campCount = campaigns.filter(c => {
    if (partner.campaign_id && c.id === partner.campaign_id) return true
    if (Array.isArray(c.partners)) return c.partners.some(cp => cp.pid === partner.id)
    return false
  }).length

  const avgs        = useMissingAverages(partner.brandId, partner.brandInfluencerId, partner.avg_likes, partner.avg_comments, partner.avg_views ?? partner.avgV)
  const avgLikes    = fmtAvg(avgs.likes)
  const avgComments = fmtAvg(avgs.comments)
  const avgViews    = fmtAvg(avgs.views)
  const noAvgs      = avgsMissing(avgs.likes, avgs.comments, avgs.views)
  const followers   = fmt(partner.follower_count ?? partner.fol)
  const engRate     = partner.engagement_rate != null ? `${partner.engagement_rate}%`
                    : partner.eng != null ? `${partner.eng}%` : "—"

  const statusStyle = STATUS_COLORS[partner.contact_status] ?? STATUS_COLORS.not_contacted
  const statusLabel = STATUS_LABELS[partner.contact_status] ?? partner.contact_status?.replace(/_/g, " ") ?? "Not Contacted"

  const TABS = ["Basic", "Order", "Attribution", "Post", "Stats", "History"]

  return (
    <>
      {/* ── Background overlay ── */}
      <div
        onClick={onClose}
        style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.3)", zIndex: 400, cursor: "pointer" }}
      />

      {/* ── Sidebar panel ── */}
      <div className="pp">
        {/* ── Header ── */}
        <div className="pph">
          <button onClick={onClose} title="Close" className="close-btn">✕</button>
          <div className="ppt" style={{ paddingRight: 40 }}>Influencer Profile</div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, marginBottom: 12, paddingRight: 40 }}>
            <div
              className="pav"
              style={partner.profile_image_url ? {
                background: `url(${partner.profile_image_url}) center/cover`,
              } : undefined}
            >
              {!partner.profile_image_url && (partner.firstName ? partner.firstName[0] : partner.handle[1]?.toUpperCase())}
            </div>
            <div style={{ flexGrow: 1, flexShrink: 0, flexBasis: "auto" }}>
              <div className="pnm">{partner.firstName} {partner.lastName}</div>
              <div className="phd">{partner.handle}</div>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "flex-start" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span className="ro-lbl">Status</span>
                <div className="ro-box" style={{ borderColor: statusStyle.color + "40", background: statusStyle.bg, color: statusStyle.color }}>
                  {statusLabel}
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span className="ro-lbl">Tier</span>
                <div className="ro-box">{partner.tierOverride || partner.tier}</div>
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
            <button className="atag plat">{partner.plat}</button>
            <button className="atag">Send Email</button>
            <button className="atag">Send DM</button>
            <button className="atag">Follow up</button>
          </div>
        </div>

        {/* ── Tabs ── */}
        <div className="pit-bar">
          {TABS.map((tab, idx) => (
            <div key={idx} className={`pit ${profileTab === idx ? "active" : ""}`} onClick={() => setProfileTab(idx)}>
              {tab}
            </div>
          ))}
        </div>

        {/* ── Body ── */}
        <div className="ppb">

          {/* ════ BASIC TAB ════ */}
          {profileTab === 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="sr4">
                <div className="sbox"><div className="slb">Followers</div><div className="svl">{followers}</div></div>
                <div className="sbox"><div className="slb">Eng Rate</div><div className="svl" style={{ color: "#2c8ec4" }}>{engRate}</div></div>
                <div className="sbox"><div className="slb">Avg Views</div><div className="svl">{avgViews}</div></div>
                <div className="sbox"><div className="slb">GMV</div><div className="svl" style={{ color: "#1fae5b" }}>{formatMoney(partner.gmv)}</div></div>
              </div>
              <div>
                <div className="section-label">Avg Metrics{noAvgs && <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0, marginLeft: 6, opacity: 0.7 }}>· {AVG_MISSING_NOTE}</span>}</div>
                <div className="avg-row">
                  <div className="avg-card"><div className="avg-val">{avgLikes}</div><div className="avg-lbl">Avg Likes</div></div>
                  <div className="avg-card"><div className="avg-val">{avgComments}</div><div className="avg-lbl">Avg Comments</div></div>
                  <div className="avg-card"><div className="avg-val">{avgViews}</div><div className="avg-lbl">Avg Views</div></div>
                </div>
              </div>
              <div className="fgrd">
                <div className="frow"><div className="flbl">Location</div><div className="fval">{partner.loc || "—"}</div></div>
                <div className="frow"><div className="flbl">Niche</div><div className="fval">{partner.niche || "—"}</div></div>
                <div className="frow"><div className="flbl">Gender</div><div className="fval">{partner.gend || "—"}</div></div>
                <div className="frow"><div className="flbl">Platform</div><div className="fval">{partner.plat}</div></div>
                <div className="frow"><div className="flbl">Commission</div><div className="fval">{partner.defComm > 0 ? partner.defComm + "%" : "—"}</div></div>
                <div className="frow"><div className="flbl">Tier</div><div className="fval">{partner.tierOverride || partner.tier}</div></div>
                <div className="frow"><div className="flbl">Email</div><div className="fval">{partner.email || "—"}</div></div>
                <div className="frow">
                  <div className="flbl">Social</div>
                  <div className="fval">
                    {partner.social_link ? (
                      <a href={partner.social_link} target="_blank" rel="noopener noreferrer" style={{ color: "#1fae5b", textDecoration: "none" }}>
                        View profile ↗
                      </a>
                    ) : "—"}
                  </div>
                </div>
              </div>
              {partner.bio && (
                <div>
                  <div className="section-label" style={{ borderTop: "none", paddingTop: 0 }}>Bio</div>
                  <p style={{ fontSize: 12, color: "#555", lineHeight: 1.5, margin: 0 }}>{partner.bio}</p>
                </div>
              )}
              <div>
                <div className="section-label">Notes</div>
                <textarea
                  className="pfi"
                  style={{ minHeight: 72, resize: "vertical" }}
                  placeholder="Add notes..."
                  value={notesValue}
                  onChange={(e) => setNotesValue(e.target.value)}
                />
              </div>
              {/* Same sticky action bar as the Influencer List profile — stays in
                  view at the bottom of the drawer while the tab scrolls. */}
              <div className="pab">
                {notesSaveState === "saved" && notesValue === savedNotes && <span style={{ marginRight: "auto", fontSize: 12, color: "#1fae5b", fontWeight: 600 }}>Saved</span>}
                {notesSaveState === "error" && <span style={{ marginRight: "auto", fontSize: 12, color: "#dc2626" }}>Couldn&apos;t save — try again</span>}
                <button className="btn-secondary" onClick={() => setNotesValue(savedNotes)} disabled={notesSaveState === "saving" || notesValue === savedNotes}
                  style={{ opacity: notesValue === savedNotes ? 0.5 : 1 }}>Cancel</button>
                <button className="btn-primary" onClick={handleNotesSave} disabled={notesSaveState === "saving" || notesValue === savedNotes}
                  style={{ opacity: notesSaveState === "saving" || notesValue === savedNotes ? 0.6 : 1 }}>
                  {notesSaveState === "saving" ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </div>
          )}

          {/* ════ ORDER TAB ════ */}
          {profileTab === 1 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="pfr">
                <div className="pfg"><div className="pfl">First name</div><input className="pfi" value={orderData.firstName} onChange={e => setOrderData(d => ({ ...d, firstName: e.target.value }))} /></div>
                <div className="pfg"><div className="pfl">Last name</div><input className="pfi" value={orderData.lastName} onChange={e => setOrderData(d => ({ ...d, lastName: e.target.value }))} /></div>
              </div>
              <div className="pfg"><div className="pfl">Contact Number</div><input className="pfi" value={orderData.contactNumber} onChange={e => setOrderData(d => ({ ...d, contactNumber: e.target.value }))} placeholder="Contact Number" /></div>
              <div className="pfg"><div className="pfl">Product Name</div><input className="pfi" value={orderData.productName} onChange={e => setOrderData(d => ({ ...d, productName: e.target.value }))} placeholder="Product Name" /></div>
              <div className="pfg"><div className="pfl">Order Number</div><input className="pfi" value={orderData.orderNumber} onChange={e => setOrderData(d => ({ ...d, orderNumber: e.target.value }))} placeholder="Order Number" /></div>
              <div className="pfg">
                <div className="pfl">Product Cost</div>
                <input className="pfi" value={formatMoney(partner.prodCost)} readOnly title="Quantity × unit cost of the products in Post Tracker's Order tab" style={{ cursor: "default" }} />
                <div style={{ fontSize: 10, color: "#9ca3af" }}>From the products in Post Tracker&apos;s Order tab</div>
              </div>
              <div className="pfg"><div className="pfl">Shipping Address</div><input className="pfi" value={orderData.shippingAddress} onChange={e => setOrderData(d => ({ ...d, shippingAddress: e.target.value }))} placeholder="Shipping Address" /></div>
              <div className="pfg"><div className="pfl">Tracking Link</div><input className="pfi" value={orderData.trackingLink} onChange={e => setOrderData(d => ({ ...d, trackingLink: e.target.value }))} placeholder="Tracking Link" /></div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}><button className="btn-primary">Save</button></div>
            </div>
          )}

          {/* ════ ATTRIBUTION TAB ════ */}
          {profileTab === 2 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="pfr">
                <div className="pfg"><div className="pfl">Discount Code</div><input className="pfi" value={orderData.discountCode} onChange={e => setOrderData(d => ({ ...d, discountCode: e.target.value }))} /></div>
                <div className="pfg"><div className="pfl">Ad Code/Spark Ads Code</div><input className="pfi" value={orderData.sparkAds} onChange={e => setOrderData(d => ({ ...d, sparkAds: e.target.value }))} placeholder="Ad Code/Spark Ads Code" /></div>
              </div>
              <div className="pfg"><div className="pfl">Affiliate Link</div><input className="pfi" value={orderData.affiliateLink} onChange={e => setOrderData(d => ({ ...d, affiliateLink: e.target.value }))} /></div>
              <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10 }}>
                {attributionSaveMessage && (
                  <div style={{ fontSize: 12, color: attributionSaveState === "error" ? "#B42318" : "#667085" }}>
                    {attributionSaveMessage}
                  </div>
                )}
                <button
                  className="btn-primary"
                  onClick={handleAttributionSave}
                  disabled={attributionSaveState === "saving"}
                  style={{ opacity: attributionSaveState === "saving" ? 0.6 : 1 }}
                >
                  {attributionSaveState === "saving" ? "Saving…" : attributionSaveState === "saved" ? "Saved" : "Save"}
                </button>
              </div>
            </div>
          )}

          {/* ════ POST TAB ════ */}
          {profileTab === 3 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="pfr">
                <div className="pfg"><div className="pfl">Post Link</div><input className="pfi" value={postData.postLink} onChange={e => setPostData(d => ({ ...d, postLink: e.target.value }))} placeholder="Post Link" /></div>
                <div className="pfg"><div className="pfl">Likes</div><input className="pfi" value={postData.likes} onChange={e => setPostData(d => ({ ...d, likes: e.target.value }))} /></div>
              </div>
              <div className="pfr">
                <div className="pfg"><div className="pfl">Sales</div><input className="pfi" value={postData.sales} onChange={e => setPostData(d => ({ ...d, sales: e.target.value }))} /></div>
                <div className="pfg"><div className="pfl">Raw Files</div><input className="pfi" value={postData.driveLink} onChange={e => setPostData(d => ({ ...d, driveLink: e.target.value }))} /></div>
              </div>
              <div className="pfr">
                <div className="pfg"><div className="pfl">Comments</div><input className="pfi" value={postData.comments} onChange={e => setPostData(d => ({ ...d, comments: e.target.value }))} /></div>
                <div className="pfg"><div className="pfl">Amount ($)</div><input className="pfi" value={postData.amount} onChange={e => setPostData(d => ({ ...d, amount: e.target.value }))} /></div>
              </div>
              <div className="pfr">
                <div className="pfg"><div className="pfl">Usage Rights</div>
                  <select className="pfi" value={postData.usageRights} onChange={e => setPostData(d => ({ ...d, usageRights: e.target.value }))}>
                    <option value="">Select...</option><option>Granted</option><option>Not Granted</option><option>Pending</option>
                  </select>
                </div>
                <div className="pfg"><div className="pfl">Views</div><input className="pfi" value={postData.views} onChange={e => setPostData(d => ({ ...d, views: e.target.value }))} /></div>
              </div>
              <div className="pfr">
                <div className="pfg"><div className="pfl">Clicks</div><input className="pfi" value={postData.clicks} onChange={e => setPostData(d => ({ ...d, clicks: e.target.value }))} /></div>
                <div className="pfg"><div className="pfl">CVR (auto)</div><input className="pfi" readOnly style={{ background: "#f0fdf4", color: "#1fae5b", fontWeight: 600 }} value={postCVR || "—"} /></div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}><button className="btn-primary">Save</button></div>
            </div>
          )}

          {/* ════ STATS TAB ════ */}
          {profileTab === 4 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
              <div className="stit">Performance</div>
              <div className="skg">
                <div className="skc"><div className="skv-dark">{(partner.clicks || 0).toLocaleString()}</div><div className="skl">Total clicks</div></div>
                <div className="skc"><div className="skv-blue">{(partner.cvr || 0).toFixed(2)}%</div><div className="skl">CVR</div></div>
                <div className="skc"><div className="skv-dark">{(partner.sales || 0).toLocaleString()}</div><div className="skl">Total sales</div></div>
                <div className="skc"><div className="skv-green">{formatMoney(partner.rev)}</div><div className="skl">Total revenue</div></div>
                <div className="skc"><div className="skv-green">{formatMoney(partner.totalSpend)}</div><div className="skl">Total spend</div></div>
                <div className="skc"><div className={(partner.roas_val || 0) >= 1 ? "skv-green" : "skv-red"}>{formatROAS(partner.rev || partner.gmv || 0, partner.totalSpend)}</div><div className="skl">ROAS</div></div>
              </div>
              <div className="breakdown-box">
                <strong>Spend breakdown:</strong>{" "}
                {formatMoney(partner.prodCost)} product COGS + {formatMoney(partner.feesPaid)} fees + {formatMoney(partner.commPaid)} commission
              </div>
              <div className="stit">Engagement</div>
              <div className="skg">
                <div className="skc"><div className="skv-dark">{followers}</div><div className="skl">Followers</div></div>
                <div className="skc"><div className="skv-blue">{engRate}</div><div className="skl">Eng. rate</div></div>
                <div className="skc"><div className="skv-dark">{avgViews}</div><div className="skl">Avg views/post</div></div>
                <div className="skc"><div className="skv-green">{formatMoney(partner.gmv || partner.rev || 0)}</div><div className="skl">GMV</div></div>
                <div className="skc"><div className="skv-dark">{campCount}</div><div className="skl">Campaigns</div></div>
              </div>
              <div className="stit">Avg Metrics{noAvgs && <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0, marginLeft: 6, opacity: 0.7 }}>· {AVG_MISSING_NOTE}</span>}</div>
              <div className="skg">
                <div className="skc"><div className="skv-dark">{avgLikes}</div><div className="skl">Avg Likes</div></div>
                <div className="skc"><div className="skv-dark">{avgComments}</div><div className="skl">Avg Comments</div></div>
                <div className="skc"><div className="skv-dark">{avgViews}</div><div className="skl">Avg Views</div></div>
              </div>
              {partner.monthly.length > 0 ? (
                <>
                  <div className="stit">Monthly breakdown</div>
                  <div className="mg">
                    {partner.monthly.map(m => (
                      <div key={m.month} className={`mc2 ${bestMonth && m.month === bestMonth.month ? "best" : ""}`}>
                        <div className="mn">{m.month}</div>
                        <div className={`mv ${bestMonth && m.month === bestMonth.month ? "mv-best" : ""}`}>{formatMoney(m.rev)}</div>
                        <div className="ms-txt">{m.sales} sales</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div style={{ textAlign: "center", padding: "24px 0", color: "#bbb", fontSize: 12 }}>
                  No monthly performance data yet
                </div>
              )}
            </div>
          )}

          {/* ════ HISTORY TAB ════ */}
          {profileTab === 5 && (
            <HistoryTab brandId={partner.brandId} biId={partner.brandInfluencerId} />
          )}

        </div>

        <style jsx>{`
          .pp { position:fixed; top:0; right:0; width:560px; max-width:100vw; height:100%; background:#fff; box-shadow:-8px 0 40px rgba(0,0,0,0.14); z-index:500; display:flex; flex-direction:column; font-family:"Inter",system-ui,sans-serif; }
          .pph { position:relative; padding:16px 20px; border-bottom:1px solid #f0f0f0; }
          .ppt { font-size:11px; font-weight:600; color:#9ca3af; letter-spacing:.1em; text-transform:uppercase; margin-bottom:12px; }
          .pav { width:44px; height:44px; border-radius:50%; background:#1fae5b; display:flex; align-items:center; justify-content:center; font-size:18px; font-weight:700; color:#fff; flex-shrink:0; box-shadow:0 0 0 3px #dcfce7; background-size:cover; background-position:center; }
          .pnm { font-size:15px; font-weight:700; color:#111827; }
          .phd { font-size:12px; color:#6b7280; margin-top:2px; }
          .ro-lbl { font-size:9px; font-weight:600; color:#9ca3af; text-transform:uppercase; letter-spacing:.06em; }
          .ro-box { font-size:11px; font-weight:600; padding:5px 10px; border-radius:8px; border:.5px solid #e5e7eb; background:#f9fafb; color:#374151; white-space:nowrap; width:115px; box-sizing:border-box; overflow:hidden; text-overflow:ellipsis; text-transform:capitalize; }

          .close-btn { position:absolute; top:16px; right:20px; z-index:1; width:30px; height:30px; border-radius:50%; border:1.5px solid #e5e7eb; background:#f9fafb; color:#374151; cursor:pointer; display:flex; align-items:center; justify-content:center; font-size:15px; font-weight:700; flex-shrink:0; line-height:1; transition:background .15s,border-color .15s,color .15s; }
          .close-btn:hover { background:#fee2e2; color:#dc2626; border-color:#fca5a5; }
          .atag { font-size:12px; font-weight:500; padding:6px 14px; border-radius:20px; cursor:pointer; border:1px solid #e5e7eb; background:#f9fafb; color:#555; }
          .atag.plat { background:#1fae5b; color:#fff; border-color:#1fae5b; }
          .pit-bar { display:flex; gap:0; padding:0 20px; border-bottom:1px solid #f0f0f0; overflow-x:auto; }
          .pit { font-size:12px; font-weight:600; padding:11px 12px; cursor:pointer; color:#9ca3af; border-bottom:2px solid transparent; white-space:nowrap; transition:color .15s; flex-shrink:0; }
          .pit.active { color:#1fae5b; border-bottom-color:#1fae5b; }
          .ppb { flex:1; overflow-y:auto; padding:18px 20px; }
          .sr4 { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; background:linear-gradient(135deg,#f0fdf4 0%,#f9fafb 100%); border-radius:12px; padding:14px; margin-bottom:4px; border:1px solid #dcfce7; }
          .sbox { text-align:center; }
          .slb { font-size:9px; font-weight:600; color:#6b7280; text-transform:uppercase; letter-spacing:.07em; }
          .svl { font-size:16px; font-weight:700; color:#111827; margin-top:3px; }
          .section-label { font-size:10px; font-weight:700; color:#9ca3af; text-transform:uppercase; letter-spacing:.08em; margin-bottom:8px; padding-top:12px; border-top:1px solid #f3f4f6; }
          .avg-row { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; }
          .avg-card { background:#fff; border:1.5px solid #e5e7eb; border-radius:10px; padding:12px 8px; text-align:center; box-shadow:0 1px 3px rgba(0,0,0,.05); }
          .avg-val { font-size:18px; font-weight:700; color:#111827; }
          .avg-lbl { font-size:9px; font-weight:600; color:#9ca3af; text-transform:uppercase; letter-spacing:.07em; margin-top:3px; }
          .fgrd { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin:4px 0 14px; }
          .frow { min-width:0; padding:10px 12px; background:#fafaf9; border:1px solid #f0f0ee; border-radius:10px; }
          .flbl { font-size:11px; font-weight:500; color:#9ca3af; margin-bottom:3px; }
          .fval { font-size:13px; color:#111827; font-weight:600; overflow-wrap:anywhere; }
          .pfr { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
          .pfg { display:flex; flex-direction:column; gap:4px; margin-bottom:10px; }
          .pfl { font-size:10px; font-weight:600; color:#6b7280; }
          .pfi { width:100%; font-size:12px; padding:8px 10px; border-radius:8px; border:1.5px solid #e5e7eb; background:#f9fafb; color:#111827; font-family:inherit; box-sizing:border-box; outline:none; transition:border-color .15s,background .15s; }
          .pfi:focus { border-color:#1fae5b; background:#fff; }
          .pfi::placeholder { color:#c4c4c4; }
          textarea.pfi { resize:vertical; min-height:70px; }
          .stit { font-size:10px; font-weight:700; color:#9ca3af; text-transform:uppercase; letter-spacing:.08em; padding:12px 0 8px; border-bottom:1px solid #f3f4f6; margin-bottom:10px; }
          .skg { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-bottom:14px; }
          .skc { background:#f9fafb; border-radius:10px; padding:10px 12px; text-align:center; border:1px solid #f3f4f6; }
          .skl { font-size:9px; font-weight:600; color:#9ca3af; text-transform:uppercase; letter-spacing:.06em; margin-top:3px; }
          .skv-green { font-size:16px; font-weight:700; color:#1fae5b; }
          .skv-dark  { font-size:16px; font-weight:700; color:#111827; }
          .skv-blue  { font-size:16px; font-weight:700; color:#2c8ec4; }
          .skv-red   { font-size:16px; font-weight:700; color:#e24b4a; }
          .breakdown-box { background:#f9fafb; border-radius:8px; padding:10px; margin-bottom:14px; font-size:11px; color:#888; border:1px solid #f3f4f6; }
          .mg { display:grid; grid-template-columns:repeat(6,1fr); gap:6px; }
          .mc2 { background:#f9fafb; border-radius:6px; padding:8px 6px; text-align:center; border:1px solid #f3f4f6; }
          .mc2.best { background:#f0fdf4; border-color:#dcfce7; }
          .mn { font-size:10px; color:#888; }
          .mv { font-size:12px; font-weight:600; color:#1e1e1e; margin-top:2px; }
          .mv-best { color:#1fae5b; }
          .ms-txt { font-size:10px; color:#888; }
          .btn-primary { background:#1fae5b; color:#fff; border:none; padding:8px 18px; border-radius:8px; cursor:pointer; font-size:12px; font-weight:600; font-family:inherit; transition:background .15s; }
          .btn-primary:hover { background:#0f6b3e; }
          .btn-secondary { background:transparent; color:#6b7280; border:1.5px solid #e5e7eb; padding:8px 16px; border-radius:8px; cursor:pointer; font-size:12px; font-weight:600; font-family:inherit; transition:background .15s,border-color .15s; }
          .btn-secondary:hover { background:#f9fafb; border-color:#d1d5db; }
          .pab { display:flex; align-items:center; justify-content:flex-end; gap:8px; position:sticky; bottom:-18px; margin:8px -20px -18px; padding:10px 20px; background:#fff; border-top:1px solid #eee; z-index:2; }

          @media (max-width:480px) {
            .pph { padding:14px 14px; }
            .ppb { padding:14px 14px; }
            .pab { bottom:-14px; margin:8px -14px -14px; padding:10px 14px; }
            .pit-bar { padding:0 14px; }
            .close-btn { top:14px; right:14px; }
            .sr4 { grid-template-columns:repeat(2,1fr); }
            .fgrd { grid-template-columns:1fr; }
            .pfr { grid-template-columns:1fr; }
            .skg { grid-template-columns:repeat(2,1fr); }
            .avg-row { grid-template-columns:repeat(3,1fr); gap:6px; }
            .mg { grid-template-columns:repeat(3,1fr); }
          }
        `}</style>
      </div>
    </>
  )
}
