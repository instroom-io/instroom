"use client"

import {
  collabLabel, removeRightsMessage, REMOVE_RIGHTS_TITLE, usageRightsLabel, usageRightsLocked, USAGE_RIGHTS_LINE, USAGE_RIGHTS_NO_TIP, USAGE_RIGHTS_PERIODS, USAGE_RIGHTS_YES_TIP,
  type Collab, type UsageRightsAnswer,
} from "@/lib/collab-types"
import { useState, useEffect } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { ConfirmationDialog } from "@/components/table-sheet/modals"
import { getCachedHistory, loadHistory, prefetchHistory } from "@/lib/activity-history"
import { EmailModal } from "@/components/shared/email-modal"
import { contactStatusLabel } from "@/components/table-sheet/utils"
import { STAGE_LABEL } from "@/components/table-sheet/constants"
import {
  DrawerShell, DrawerHeader, DrawerControl, DrawerTabs, DrawerBody, DrawerActionBar, resolveActiveTab, type DrawerTab,
} from "@/components/shared/influencer-drawer"
import { DeclineModal } from "@/components/shared/decline-modal"
import { AttributionTab } from "@/components/shared/attribution-tab"
import { InfluencerStatsTab, prefetchStats } from "@/components/shared/influencer-stats-tab"
import { useClosedData } from "@/hooks/useClosedData"
import {
  ReadOnlyTabPlaceholder, ReadOnlyOrderTab, ReadOnlyPostTab, ReadOnlyPaidCollabTab,
} from "@/components/pipeline/post-tracker-readonly-tabs"
import { allowedTransitions, formatDealRate } from "@/lib/pipeline-transitions"
import { fmtAvg, avgsMissing, AVG_MISSING_NOTE } from "@/lib/avg-metrics"
import { useMissingAverages } from "@/hooks/useMissingAverages"

// ─── Types ────────────────────────────────────────────────────────────────────
interface MonthlyData {
  month: string; posts: number; clicks: number; rev: number; eng: number; sales: number
}
interface ProductSend {
  date: string; product: string; cost: number; reason: string
}

export interface Partner {
  id: number
  handle: string
  firstName: string
  lastName: string
  birthday: string
  plat: string
  niche: string
  gend: string
  loc: string
  tier: string
  tierOverride: string | null
  onRet: boolean
  retFee: number
  defComm: number
  commSt: string
  clicks: number; cvr: number; sales: number; aov: number; rev: number
  fol: number; eng: number; avgV: number; gmv: number
  added: Date
  prods: ProductSend[]
  prodCost: number; feesPaid: number; commPaid: number; totalSpend: number
  roi_val: number; roas_val: number
  monthly: MonthlyData[]
  ppm: number; hClicks: number; hSales: number; hRev: number; hCVR: number; hPosts: number
  avg_likes?: number | null
  avg_comments?: number | null
  avg_views?: number | null
  follower_count?: number | null
  engagement_rate?: number | null
  affiliate_id?: string | null
  ref_code?: string | null
  coupon?: string | null
  spark_ads?: string | null
  affiliate_link?: string | null
  brandInfluencerId?: string
  brandId?: string
  agreedRate?: number | null
  internalRating?: number | null
  likesCount?: number
  commentsCount?: number
  viewsCount?: number
  orderStatus?: string | null
  campaignName?: string | null
  contactStatus?: string
  email?: string | null
  /**
   * The influencer's stored avatar — the permanent Cloudinary URL the
   * Influencer List saves on the Influencer record. Read straight from the
   * pipeline payload; nothing is uploaded or re-fetched here.
   */
  profileImageUrl?: string | null
  /** Collaboration Type — same value persisted in product_details.campaignType,
   *  shared with the Pipeline board and Post Tracker so all three stay in sync. */
  collabType?: string
  /** Type + Paid / Affiliate add-ons (lib/collab-types). */
  collab?: Collab | null
  /** product_details.usageRights (INS-039). */
  usageRights?: string | null
  /** Usage rights "For how long?" (INS-040). */
  usageRightsPeriod?: string
  /** Basic tab's free-text notes — BrandInfluencer.notes. */
  notes?: string
}

interface Deliverable { name: string; posted: boolean }
interface CampaignPartner {
  pid: number; payStatus: number; deliverables: Deliverable[]
  fee: number; productCost: number; commPaid: number
  revenue: number; views: number; likes: number; engRate: number
}
export interface Campaign {
  id: number; name: string; status: string; start: string; end: string
  budget: number; type: string; notes: string; partners: CampaignPartner[]
}

// ─── Activity log types ───────────────────────────────────────────────────────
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
  "influencer.updated":          { bg: "#e0f2fe", color: "#0369a1" },
  "influencer.identity_changed": { bg: "#fef3c7", color: "#92400e" },
  "outreach.auto_sent":          { bg: "#e0f2fe", color: "#075985" },
  "outreach.auto_followup_sent": { bg: "#e0f2fe", color: "#075985" },
}

function formatActivityDate(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit",
  })
}

// History shows the boards' column names, not stored values.
const BOARD_STAGE_NAME: Record<string, string> = {
  not_contacted: "For Outreach", pending: "For Outreach", contacted: "Contacted",
  negotiating: "In Conversation", interested: "In Conversation", agreed: "Deal Agreed",
  for_order_creation: "Post Tracker", not_interested: "Not Interested",
}
const stageName = (v: unknown) =>
  typeof v === "number" || /^\d+$/.test(String(v))
    ? STAGE_LABEL[Number(v)] ?? String(v)
    : BOARD_STAGE_NAME[String(v)] ?? contactStatusLabel(String(v ?? ""))

function formatActivityDetails(action: string, details: Record<string, unknown>): string {
  switch (action) {
    case "pipeline.stage_changed":
      return `${stageName(details.from)} → ${stageName(details.to)}`
    case "pipeline.status_changed":
      if (details.ni_reason) return `${stageName(details.from)} → ${stageName(details.to)} · "${details.ni_reason}"`
      return `${stageName(details.from)} → ${stageName(details.to)}`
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
    case "influencer.identity_changed":
      // Completed early (INS-037) carries why, e.g. "Accepted with 2 of 3: …".
      return `${details.from} → ${details.to}${details.reason ? ` · ${details.reason}` : ""}`
    case "outreach.auto_followup_sent":
      return `Follow-up ${details.step ?? ""} to ${details.to}`
    case "outreach.auto_sent":
      return details.subject ? `"${details.subject}" to ${details.to}` : ""
    case "influencer.updated": {
      const fields = details.fields as string[] | undefined
      return fields?.length ? `Updated ${fields.length} field${fields.length > 1 ? "s" : ""}` : ""
    }
    default:
      return ""
  }
}

// ─── HistoryTab ───────────────────────────────────────────────────────────────
export function HistoryTab({ brandId, biId }: { brandId?: string; biId?: string }) {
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

// ─── LastEditedBy — compact "who touched this last" strip for the Basic tab ───
// Exported: Post Tracker's Basic tab reuses this, same as HistoryTab below.
export function LastEditedBy({ brandId, biId }: { brandId?: string; biId?: string }) {
  // Newest entry of the preloaded history; keyed so a switch never shows the previous one.
  const key = `${brandId}/${biId}`
  const cachedLogs = getCachedHistory<ActivityLog>(brandId, biId)
  const [result, setResult] = useState<{ key: string; log: ActivityLog | null } | null>(null)

  useEffect(() => {
    if (!brandId || !biId) return
    let cancelled = false
    loadHistory<ActivityLog>(brandId, biId)
      .then(logs => { if (!cancelled) setResult({ key, log: logs[0] ?? null }) })
      .catch(() => { if (!cancelled) setResult({ key, log: null }) })
    return () => { cancelled = true }
  }, [brandId, biId, key])

  const log = result?.key === key ? result.log : cachedLogs?.[0] ?? null
  if (!log) return null

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "#9ca3af", padding: "6px 10px", background: "#f9fafb", borderRadius: 8, border: "1px solid #f3f4f6" }}>
      <span>Last updated by <strong style={{ color: "#374151", fontWeight: 600 }}>{log.user?.name ?? "Unknown user"}</strong></span>
      <span style={{ opacity: 0.5 }}>·</span>
      <span>{formatActivityDate(log.created_at)}</span>
    </div>
  )
}

// ─── NI Modal ────────────────────────────────────────────────────────────────
// ─── Helpers ──────────────────────────────────────────────────────────────────
function autoTier(rev: number) { return rev >= 10001 ? "Gold" : rev >= 2001 ? "Silver" : "Bronze" }

function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—"
  const num = Number(n)
  if (isNaN(num)) return "—"
  if (num >= 1_000_000) return (num / 1_000_000).toFixed(1) + "M"
  if (num >= 1_000) return (num / 1_000).toFixed(1) + "K"
  return String(num)
}



// ─── Main Component ───────────────────────────────────────────────────────────
export default function InfluencerProfileSidebar({
  partner,
  allPartners,
  onClose,
  onPipelineStatusChange,
  onUsageRightsSaved,
}: {
  partner:                  Partner
  campaigns:                Campaign[]
  allPartners:              Partner[]
  onClose:                  () => void
  onPipelineStatusChange?:  (biId: string, newStatus: string, niReason?: string, declineNotes?: string) => void
  /** Called after usage rights are saved here, so the board can refresh. */
  onUsageRightsSaved?:      () => void
}) {
  const [profileTab,     setProfileTab]     = useState(0)
  // Load the Stats tab in the background as the drawer opens, so it is ready
  // when clicked. (Attribution here is filled from the partner payload.)
  useEffect(() => { prefetchStats(partner.brandId, partner.brandInfluencerId); prefetchHistory(partner.brandId, partner.brandInfluencerId) }, [partner.brandId, partner.brandInfluencerId])
  const [pipelineStatus, setPipelineStatus] = useState(partner.commSt || "For Outreach")
  // Collaboration type — initialized from the real persisted value (shared
  // with Pipeline + Post Tracker via product_details.campaignType) instead of
  // always resetting to "Gifting" regardless of what's actually saved.
  const [showNIModal,    setShowNIModal]    = useState(false)
  const [prevStatus,     setPrevStatus]     = useState(partner.commSt || "For Outreach")
  const [showEmailModal, setShowEmailModal] = useState(false)

  // Follow the persisted stage whenever it changes underneath this panel.
  //
  // The dropdown sets `pipelineStatus` optimistically so it responds instantly,
  // but the parent is the one that actually persists the move, and it can end
  // up somewhere other than what was picked: moving to Deal Agreed opens a
  // collaboration-type modal that the user can cancel, and any write can fail
  // and roll back. Without this the dropdown would keep displaying a stage the
  // record never reached. Re-syncing from the parent's value also keeps the
  // panel correct when the same influencer is moved from the board behind it.
  useEffect(() => {
    const persisted = partner.commSt || "For Outreach"
    setPipelineStatus(persisted)
    setPrevStatus(persisted)
  }, [partner.commSt])


  // Usage rights (INS-039): Yes / No, changeable any time after the deal.
  // Saved through the same Post Tracker route, which logs it in History.
  const [usageRights, setUsageRights] = useState(partner.usageRights ?? "")
  useEffect(() => { setUsageRights(partner.usageRights ?? "") }, [partner.usageRights])
  const [rightsPeriod, setRightsPeriod] = useState(partner.usageRightsPeriod ?? "")
  useEffect(() => { setRightsPeriod(partner.usageRightsPeriod ?? "") }, [partner.usageRightsPeriod])
  const [savingRights, setSavingRights] = useState(false)
  const saveRights = async (patch: { usageRights?: UsageRightsAnswer; usageRightsPeriod?: string }) => {
    if (!partner.brandId || !partner.brandInfluencerId) return
    const prev = { usageRights, rightsPeriod }
    if (patch.usageRights) setUsageRights(patch.usageRights)
    if (patch.usageRightsPeriod !== undefined) setRightsPeriod(patch.usageRightsPeriod)
    setSavingRights(true)
    const rollback = () => { setUsageRights(prev.usageRights); setRightsPeriod(prev.rightsPeriod) }
    try {
      const res = await fetch(`/api/brand/${partner.brandId}/closed/${partner.brandInfluencerId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
      })
      if (!res.ok) rollback()
      else onUsageRightsSaved?.()
    } catch {
      rollback()
    } finally {
      setSavingRights(false)
    }
  }
  // Yes → No asks first (INS-041): saved Drive files go to the trash.
  const [confirmRemoveRights, setConfirmRemoveRights] = useState(false)
  const handleUsageRightsChange = (v: UsageRightsAnswer) => {
    if (v === "not_granted" && usageRights === "granted") setConfirmRemoveRights(true)
    else void saveRights({ usageRights: v })
  }

  // Notes uses the same pipeline route the Stage/Collaboration Type dropdowns use.
  const [notesValue, setNotesValue] = useState(partner.notes ?? "")
  // Last saved text — what Cancel restores and what "changed" is measured against.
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
    } catch {
      setNotesSaveState("error")
    } finally {
      setTimeout(() => setNotesSaveState("idle"), 3000)
    }
  }

  const tier = partner.tierOverride || autoTier(partner.rev)
  const avgs = useMissingAverages(partner.brandId, partner.brandInfluencerId, partner.avg_likes, partner.avg_comments, partner.avg_views)

  const followers   = fmt(partner.follower_count ?? partner.fol)
  const engRate     = partner.engagement_rate != null ? `${partner.engagement_rate}%`
                    : partner.eng != null ? `${partner.eng}%` : "—"

  // Same tabs as Post Tracker's drawer. Order, Post and Paid collab are view-only
  // here (edited in Post Tracker) and disabled until the influencer is there.
  const TABS = ["Basic", "Order", "Attribution", "Post", "Stats", "Paid collab details", "History"]
  const inPostTracker = partner.commSt === "For Order Creation"
  const { data: closedRows, isLoading: closedLoading } = useClosedData(inPostTracker ? partner.brandId : undefined)
  const closedRow = inPostTracker ? closedRows.find((r) => r.id === partner.brandInfluencerId) : undefined
  const tabDisabledReason = (idx: number): string | null => {
    if (idx !== 1 && idx !== 3 && idx !== 5) return null
    if (!inPostTracker) return "Available once this influencer is in Post Tracker"
    if (idx === 5 && !partner.collab?.paid) return "Only for paid collaborations"
    return null
  }
  // Hidden (not greyed) for non-paid types, as in Post Tracker.
  const drawerTabs: DrawerTab[] = TABS.map((label, id) => ({
    id, label,
    disabledReason: tabDisabledReason(id),
    hidden: id === 5 && !partner.collab?.paid,
  }))
  // Falls back to Basic if the open tab becomes unavailable (e.g. another influencer).
  const activeTab = resolveActiveTab(drawerTabs, profileTab)


  // ── Pipeline dropdown change handler ─────────────────────────────────────
  const handlePipelineChange = (newStatus: string) => {
    if (newStatus === "Not Interested") {
      setPrevStatus(pipelineStatus)
      setShowNIModal(true)
      return
    }
    setPipelineStatus(newStatus)
    if (onPipelineStatusChange && partner.brandInfluencerId) {
      onPipelineStatusChange(partner.brandInfluencerId, newStatus)
    }
  }

  const handleNIConfirm = (reason: string, declineNotes?: string) => {
    setShowNIModal(false)
    setPipelineStatus("Not Interested")
    if (onPipelineStatusChange && partner.brandInfluencerId) {
      onPipelineStatusChange(partner.brandInfluencerId, "Not Interested", reason, declineNotes)
    }
  }

  const handleNICancel = () => {
    setShowNIModal(false)
    setPipelineStatus(prevStatus)
  }

  return (
    <>
      <ConfirmationDialog
        isOpen={confirmRemoveRights}
        onClose={() => setConfirmRemoveRights(false)}
        onConfirm={() => { setConfirmRemoveRights(false); void saveRights({ usageRights: "not_granted" }) }}
        title={REMOVE_RIGHTS_TITLE}
        message={removeRightsMessage(`${partner.firstName} ${partner.lastName}`.trim() || `@${partner.handle}`)}
        confirmText="Remove usage rights"
        variant="danger"
      />
      {/* ── NI Modal ── */}
      {showNIModal && (
        <DeclineModal
          name={`${partner.firstName} ${partner.lastName}`.trim() || partner.handle}
          handle={partner.handle}
          profileImageUrl={partner.profileImageUrl ?? null}
          onConfirm={handleNIConfirm}
          onCancel={handleNICancel}
        />
      )}

      {/* ── Email Modal ── */}
      {showEmailModal && (
        <EmailModal
          partnerName={`${partner.firstName} ${partner.lastName}`.trim() || partner.handle}
          handle={partner.handle}
          platform={partner.plat}
          brandId={partner.brandId}
          defaultTo={partner.email || ""}
          onClose={() => setShowEmailModal(false)}
        />
      )}

      <DrawerShell onClose={onClose}>
        <DrawerHeader
          name={`${partner.firstName} ${partner.lastName}`}
          handle={partner.handle}
          platform={partner.plat}
          avatarUrl={partner.profileImageUrl}
          onSendEmail={() => setShowEmailModal(true)}
          controls={<>
            <DrawerControl label="Stage">
              <select
                className="ssel"
                value={pipelineStatus}
                onChange={(e) => handlePipelineChange(e.target.value)}
                style={{
                  borderColor: pipelineStatus === "Not Interested" ? "#fca5a5" : undefined,
                  background:  pipelineStatus === "Not Interested" ? "#fef2f2" : undefined,
                  color:       pipelineStatus === "Not Interested" ? "#dc2626" : undefined,
                }}
              >
                {/* Current stage plus only the moves lib/pipeline-transitions allows. */}
                <option value={pipelineStatus} disabled
                  style={pipelineStatus === "Not Interested" ? { color: "#dc2626", fontWeight: 600 } : undefined}>
                  {pipelineStatus}
                </option>
                {allowedTransitions(pipelineStatus).map((s) => (
                  <option key={s} value={s}
                    style={s === "Not Interested" ? { color: "#dc2626", fontWeight: 600 } : undefined}>
                    {s}
                  </option>
                ))}
              </select>
            </DrawerControl>
            {/* Collaboration type only exists once a deal is agreed: moving to
                Deal Agreed asks for it. Before that there's nothing to choose. */}
            {(pipelineStatus === "Deal Agreed" || pipelineStatus === "For Order Creation") && (<>
            {partner.collab && partner.collab.type !== "seeding" && (
            <DrawerControl label="Usage rights">
              <select
                className="csel"
                value={usageRights === "granted" || usageRights === "not_granted" ? usageRights : ""}
                onChange={(e) => { const v = e.target.value; if (v === "granted" || v === "not_granted") void handleUsageRightsChange(v) }}
                disabled={savingRights || usageRightsLocked(partner.collab.type)}
                title={usageRightsLocked(partner.collab.type) ? "Always included with UGC" : USAGE_RIGHTS_LINE}
              >
                {usageRights !== "granted" && usageRights !== "not_granted" && (
                  <option value="" disabled>{usageRightsLabel(usageRights)}: answer Yes or No</option>
                )}
                <option value="granted" title={USAGE_RIGHTS_YES_TIP}>Yes, with usage rights</option>
                <option value="not_granted" title={USAGE_RIGHTS_NO_TIP}>No usage rights</option>
              </select>
            </DrawerControl>
            )}
            {partner.collab && usageRights === "granted" && (
            <DrawerControl label="For how long?">
              <select
                className="csel"
                value={rightsPeriod}
                onChange={(e) => void saveRights({ usageRightsPeriod: e.target.value })}
                disabled={savingRights}
                title="Counted from the post or content-received date. The team is alerted 7 days before it ends."
              >
                {USAGE_RIGHTS_PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </DrawerControl>
            )}
            <DrawerControl label="Collaboration Type">
              {/* Set once on the Deal Agreed pop-up (INS-038). */}
              <div
                className="csel"
                style={{ display: "flex", alignItems: "center", cursor: "default" }}
                title="Set on the Deal Agreed pop-up from what was agreed. The type doesn't change later."
              >
                {collabLabel(partner.collab ?? null)}
              </div>
            </DrawerControl>
            </>)}
          </>}
          notice={pipelineStatus === "Not Interested" && (
            <div style={{ marginTop: 8, padding: "6px 12px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8, fontSize: 11, color: "#dc2626", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span>✕</span> Marked as Not Interested
            </div>
          )}
        />

        <DrawerTabs tabs={drawerTabs} active={activeTab} onSelect={setProfileTab} />

        <DrawerBody>

          {/* ════ BASIC TAB ════ — Post Tracker's layout plus the Pipeline extras */}
          {activeTab === 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <LastEditedBy brandId={partner.brandId} biId={partner.brandInfluencerId} />
              <div className="sr4">
                <div className="sbox"><div className="slb">Followers</div><div className="svl">{followers}</div></div>
                <div className="sbox"><div className="slb">Eng Rate</div><div className="svl" style={{ color: "#2c8ec4" }}>{engRate}</div></div>
                <div className="sbox" title="Flat fee + commission per sale"><div className="slb">Rate</div><div className="svl" style={{ color: "#1fae5b" }}>{formatDealRate(partner.agreedRate, partner.defComm)}</div></div>
                <div className="sbox"><div className="slb">Rating</div><div className="svl">{partner.internalRating ? `${partner.internalRating}/5` : "—"}</div></div>
              </div>
              <div>
                <div className="section-label">Avg Metrics{avgsMissing(avgs.likes, avgs.comments, avgs.views) && <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0, marginLeft: 6, opacity: 0.7 }}>· {AVG_MISSING_NOTE}</span>}</div>
                <div className="avg-row">
                  <div className="avg-card"><div className="avg-val">{fmtAvg(avgs.likes)}</div><div className="avg-lbl">Avg Likes</div></div>
                  <div className="avg-card"><div className="avg-val">{fmtAvg(avgs.comments)}</div><div className="avg-lbl">Avg Comments</div></div>
                  <div className="avg-card"><div className="avg-val">{fmtAvg(avgs.views)}</div><div className="avg-lbl">Avg Views</div></div>
                </div>
              </div>
              {/* Notes sit right under the metrics so they don't need a scroll. */}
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
              <div className="fgrd">
                <div className="frow"><div className="flbl">Location</div><div className="fval">{partner.loc || "—"}</div></div>
                <div className="frow"><div className="flbl">Niche</div><div className="fval">{partner.niche || "—"}</div></div>
                <div className="frow"><div className="flbl">Platform</div><div className="fval">{partner.plat || "—"}</div></div>
                <div className="frow"><div className="flbl">Email</div><div className="fval">{partner.email || "—"}</div></div>
                <div className="frow"><div className="flbl">Order Status</div><div className="fval">{partner.orderStatus || "—"}</div></div>
                {/* No Stage / Contact Status boxes: the Stage dropdown in the header is the only stage. */}
                <div className="frow"><div className="flbl">Campaign</div><div className="fval">{partner.campaignName || "—"}</div></div>
                <div className="frow"><div className="flbl">Gender</div><div className="fval">{partner.gend || "—"}</div></div>
                <div className="frow"><div className="flbl">Tier</div><div className="fval">{tier}</div></div>
              </div>
              <DrawerActionBar>
                {notesSaveState === "saved" && notesValue === savedNotes && <span style={{ marginRight: "auto", fontSize: 12, color: "#1fae5b", fontWeight: 600 }}>Saved</span>}
                {notesSaveState === "error" && <span style={{ marginRight: "auto", fontSize: 12, color: "#dc2626" }}>Couldn&apos;t save — try again</span>}
                <button className="btn-secondary" onClick={() => setNotesValue(savedNotes)} disabled={notesSaveState === "saving" || notesValue === savedNotes}
                  style={{ opacity: notesValue === savedNotes ? 0.5 : 1 }}>Cancel</button>
                <button className="btn-primary" onClick={handleNotesSave} disabled={notesSaveState === "saving" || notesValue === savedNotes}
                  style={{ opacity: notesSaveState === "saving" || notesValue === savedNotes ? 0.6 : 1 }}>
                  {notesSaveState === "saving" ? "Saving…" : "Save Changes"}
                </button>
              </DrawerActionBar>
            </div>
          )}

          {/* ════ ORDER / POST / PAID COLLAB — read-only, from Post Tracker's data ════ */}
          {(activeTab === 1 || activeTab === 3 || activeTab === 5) && !closedRow && (
            <ReadOnlyTabPlaceholder loading={closedLoading} brandId={partner.brandId} />
          )}
          {activeTab === 1 && closedRow && <ReadOnlyOrderTab inf={closedRow} brandId={partner.brandId} />}
          {activeTab === 3 && closedRow && <ReadOnlyPostTab inf={closedRow} brandId={partner.brandId} />}
          {activeTab === 5 && closedRow && <ReadOnlyPaidCollabTab inf={closedRow} brandId={partner.brandId} />}

          {/* ════ ATTRIBUTION TAB ════ */}
          {activeTab === 2 && (
            <AttributionTab
              brandId={partner.brandId}
              brandInfluencerId={partner.brandInfluencerId}
              firstName={partner.firstName}
              initial={{ coupon: partner.coupon, refCode: partner.ref_code, affiliateLink: partner.affiliate_link, sparkAds: partner.spark_ads }}
            />
          )}

          {/* ════ STATS TAB ════ */}
          {activeTab === 4 && (
            <InfluencerStatsTab brandId={partner.brandId} brandInfluencerId={partner.brandInfluencerId} allowManualEntry />
          )}

          {/* ════ HISTORY TAB ════ */}
          {activeTab === 6 && (
            <HistoryTab brandId={partner.brandId} biId={partner.brandInfluencerId} />
          )}

        </DrawerBody>

        <style jsx>{`

          /* Pipeline select */
          .ssel { font-size:11px; padding:5px 10px; border-radius:8px; border:.5px solid #f4b740; background:#fffbeb; color:#854f0b; cursor:pointer; font-family:inherit; font-weight:500; transition:all .15s; width:115px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }

          /* Collab type select — adapts colour via inline style */
          .csel { font-size:11px; padding:5px 10px; border-radius:8px; border:1px solid #e5e7eb; background:#f9fafb; color:#374151; cursor:pointer; font-family:inherit; font-weight:600; transition:all .15s; width:115px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }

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
          .btn-primary { background:#1fae5b; color:#fff; border:none; padding:9px 20px; border-radius:8px; cursor:pointer; font-size:13px; font-weight:600; font-family:inherit; transition:background .15s; }
          .btn-primary:hover { background:#0f6b3e; }
          .btn-secondary { background:transparent; color:#6b7280; border:1.5px solid #e5e7eb; padding:9px 18px; border-radius:8px; cursor:pointer; font-size:13px; font-weight:600; font-family:inherit; transition:background .15s,border-color .15s; }
          .btn-secondary:hover { background:#f9fafb; border-color:#d1d5db; }
        `}</style>
      </DrawerShell>
    </>
  )
}