// app/dashboard/pipeline/kanban/kanban-board.tsx
// FIXED: Collaboration Type modal now fires BEFORE moving to Deal Agreed
// FIXED: Quick-move buttons simplified to "→ Deal Agreed" + "✕ Not Interested" only
// FIXED: Move to Post Tracker goes directly to For Order Creation (no modal)
// FIXED: For Order Creation and Not Interested cards persist on refresh
// ADDED: Column info tooltips (ⓘ) on all column headers
// ADDED: Niche + Location tag-based multi-select filters

"use client"

import { useState, useEffect, useMemo, useRef, useCallback, memo, type CSSProperties } from "react"
import { useSearchParams } from "next/navigation"
import ReactDOM from "react-dom"
import {
  DndContext,
  DragOverlay,
  closestCorners,
  PointerSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
  type DragEndEvent,
} from "@dnd-kit/core"
import { useDroppable } from "@dnd-kit/core"
import { useDraggable } from "@dnd-kit/core"
import {
  IconLayoutKanban,
  IconList,
  IconFilter,
  IconSearch,
  IconLocation,
  IconX,
  IconLayoutList,
  IconChevronDown,
  IconChevronUp,
  IconAlertCircle,
  IconArrowRight,
  IconPackage,
  IconGift,
  IconCamera,
  IconStar,
} from "@tabler/icons-react"

import InfluencerProfileSidebar, {
  type Partner,
  type Campaign,
} from "@/components/InfluencerProfileSidebar"

import { usePipelineData, setPipelineOutreachStatus, applyStatusChange, withCollab, type PipelineInfluencer } from "@/hooks/usePipelineData"
import { invalidateInfluencerDerivedCaches, pipelineCacheKey } from "@/lib/cache-invalidation"
import { DataSyncStatus } from "@/components/data-sync-status"
import { SaveStatusPill } from "@/components/save-status-pill"
import { StaleDataNotice } from "@/components/stale-data-notice"
import { ProfilePicture, PlatformIcon } from "@/components/table-sheet/ui-atoms"
import { getPlatformLabel } from "@/components/table-sheet/utils"
import { DEFAULT_PLATFORMS } from "@/components/table-sheet/constants"
import { useBrandCapabilities } from "@/hooks/useBrandCapabilities"
import { BoardSkeleton } from "@/components/shared/skeletons"
import { DeclineModal } from "@/components/shared/decline-modal"
import { StageActionButton } from "@/components/shared/stage-action-button"
import { InfoTooltip } from "@/components/shared/anchored-tooltip"
import { dealNeedsPosts, dealPlatformFor, isUgcDeal, type DealInput } from "@/lib/deal-posts"
import { DealPostsEditor, dealBlockReason } from "@/components/pipeline/deal-posts-editor"
import {
  AFFILIATE_METHODS, COLLAB_TYPE_INFO, USAGE_RIGHTS_LINE, USAGE_RIGHTS_NO_TIP, USAGE_RIGHTS_YES_TIP, asksUsageRights, collabLabel,
  USAGE_RIGHTS_PERIODS, type AffiliateMethod, type CollabAddons, type UsageRightsAnswer, type UsageRightsPeriod,
} from "@/lib/collab-types"

/** Commission-based types; the hand-over asks for the rate. */
import { useBrandTaxonomy } from "@/hooks/useBrandTaxonomy"
import { declineBucket } from "@/lib/decline-reasons"
import { ConfirmationDialog } from "@/components/table-sheet/modals"
import {
  allowedTransitions,
  isTerminalStage,
  isTransitionAllowed,
  suggestedTransitions,
  transitionRefusalReason,
  formatDealRate,
} from "@/lib/pipeline-transitions"

// ─── Constants ────────────────────────────────────────────────────────────────

// ─── Collaboration Types ──────────────────────────────────────────────────────
/**
 * How many bulk status writes may be in flight at once.
 *
 * Two, not unbounded: the Prisma pool is capped at connection_limit=3, so a
 * request per selected row queues against three connections and crosses the
 * 10s pool timeout. Two leaves one connection for whatever the user does next.
 */
const BULK_CONCURRENCY = 2

// ─── Undo window ──────────────────────────────────────────────────────────────
// A move shows on the board at once but is only SENT when this window closes.
// Undo inside it simply drops the pending move: nothing reaches the server, so
// no History entry, notification or affiliate provisioning ever happens for a
// misclick. History therefore logs a move only after the window closes.
const UNDO_WINDOW_MS = 10_000

type MoveExtra = {
  niReason?: string
  declineNotes?: string
  collaborationType?: string
  deal?: DealInput
  addons?: CollabAddons
  usageRights?: UsageRightsAnswer
  usageRightsPeriod?: UsageRightsPeriod
  agreedRate?: number
  commissionRate?: number
}
interface PendingMove { id: string; newStatus: string; extra?: MoveExtra; name?: string }
interface PendingGroup {
  key: number
  moves: PendingMove[]
  /** Toast text, e.g. "Fabian moved to Contacted". */
  message: string
  /** A bulk move: saved with capped concurrency, failures re-selected. */
  bulk: boolean
  stageTitle: string
  timer?: ReturnType<typeof setTimeout>
}

// Seeding, Gifting, UGC (INS-038). Paid and Affiliate are add-ons on top of a
// type — see lib/collab-types. Free product is part of every type.
const COLLAB_TYPES = [
  {
    id: "seeding",
    title: COLLAB_TYPE_INFO.seeding.title,
    description: COLLAB_TYPE_INFO.seeding.description,
    icon: <IconGift size={20} />,
    color: "bg-purple-50 text-purple-700 border-purple-200",
    hoverColor: "hover:border-purple-400 hover:bg-purple-100",
    selectedColor: "border-purple-500 bg-purple-100 ring-2 ring-purple-500/20",
    dotColor: "bg-purple-500",
  },
  {
    id: "gifting",
    title: COLLAB_TYPE_INFO.gifting.title,
    description: COLLAB_TYPE_INFO.gifting.description,
    icon: <IconStar size={20} />,
    color: "bg-blue-50 text-blue-700 border-blue-200",
    hoverColor: "hover:border-blue-400 hover:bg-blue-100",
    selectedColor: "border-blue-500 bg-blue-100 ring-2 ring-blue-500/20",
    dotColor: "bg-blue-500",
  },
  {
    id: "ugc",
    title: COLLAB_TYPE_INFO.ugc.title,
    description: COLLAB_TYPE_INFO.ugc.description,
    icon: <IconCamera size={20} />,
    color: "bg-orange-50 text-orange-700 border-orange-200",
    hoverColor: "hover:border-orange-400 hover:bg-orange-100",
    selectedColor: "border-orange-500 bg-orange-100 ring-2 ring-orange-500/20",
    dotColor: "bg-orange-500",
  },
] as const

type CollabType = (typeof COLLAB_TYPES)[number]["id"]

// ─── Column definitions ──────────────────────────────────────────────────────
const columns = [
  { key: "for-outreach",       title: "For Outreach",       color: "bg-yellow-400", status: "For Outreach",       visible: true },
  { key: "contacted",          title: "Contacted",           color: "bg-orange-400", status: "Contacted",          visible: true },
  { key: "in-conversation",    title: "In Conversation",     color: "bg-blue-400",   status: "In Conversation",    visible: true },
  { key: "deal-agreed",        title: "Deal Agreed",         color: "bg-green-500",  status: "Deal Agreed",        visible: true },
  { key: "for-order-creation", title: "For Order Creation",  color: "bg-[#1FAE5B]",  status: "For Order Creation", visible: false },
  { key: "not-interested",     title: "Not Interested",      color: "bg-red-500",    status: "Not Interested",     visible: true },
]

// ─── Column tooltip descriptions ─────────────────────────────────────────────
const COLUMN_INFO: Record<string, { short: string; move?: string; terminal?: boolean }> = {
  "For Outreach": {
    short: "Influencers you've identified and want to contact. No message sent yet — this is your ready-to-contact queue.",
    move:  "Move to Deal Agreed once you've locked terms, or Not Interested to skip them.",
  },
  "Contacted": {
    short: "Initial outreach sent via email, DM, or phone. Waiting for their reply — the ball is in their court.",
    move:  "Move to Deal Agreed when terms are locked, or Not Interested if they decline or go cold.",
  },
  "In Conversation": {
    short: "They replied and you're actively negotiating — rate, deliverables, timeline, or product fit.",
    move:  "Move to Deal Agreed when terms are locked, or Not Interested if negotiations fall apart.",
  },
  "Deal Agreed": {
    short: "Terms confirmed and collaboration type selected. Click 'Move to Post Tracker' to proceed with shipping.",
    move:  "Click the 'Move to Post Tracker' button on the card to proceed.",
  },
  "For Order Creation": {
    short: "Address confirmed — ready to order and ship the product. Cards here also appear in Post Tracker for your fulfilment team.",
    terminal: true,
  },
  "Not Interested": {
    short: "Collaboration didn't happen. Moving here requires a reason: Hard pass (don't contact again) or Soft pass (follow up next campaign). You can move a creator back to For Outreach if things change; Hard passes ask you to confirm first.",
  },
}

// ─── Column info tooltip component ───────────────────────────────────────────
function ColumnInfoTooltip({ status, variant }: { status: string; variant: "light" | "dark" }) {
  const info = COLUMN_INFO[status]
  if (!info) return null

  const borderColor = variant === "dark" ? "border-white/60" : "border-red-400/60"
  const textColor   = variant === "dark" ? "text-white"      : "text-red-700"

  return (
    <InfoTooltip iconClassName={`${borderColor} ${textColor}`}>
      <p className="font-semibold text-gray-900 mb-1 text-[11px]">{status}</p>
      <p className="text-gray-600">{info.short}</p>
      {info.move && (
        <p className="mt-1.5 text-gray-400 border-t border-gray-100 pt-1.5">
          <span className="font-medium text-gray-500">Next → </span>{info.move}
        </p>
      )}
      {info.terminal && (
        <p className="mt-1.5 text-[10px] font-medium text-red-500 border-t border-gray-100 pt-1.5 uppercase tracking-wide">
          Terminal — cannot be moved
        </p>
      )}
    </InfoTooltip>
  )
}

// Same terminal set the shared transition rules use — see isTerminalStage.
const isTerminal            = isTerminalStage
const getStatusFromColumnKey = (key: string)   => columns.find((c) => c.key === key)?.status ?? key

/**
 * Does an influencer belong under `columnStatus` on this board?
 *
 * Deal Agreed is the one status that is wider than a plain equality check.
 * Confirming a Collaboration Type sends the row straight to Post Tracker's
 * entry stage, so derivePipelineStatus (app/api/brand/[brandId]/pipeline)
 * reports it as "For Order Creation" — a column this board does not show.
 * Deal Agreed therefore covers both: the deal IS agreed either way, and the
 * later stage is where the order lives, not a different outcome.
 *
 * Shared by every view so they cannot disagree. The board column applied this
 * widening and the list view did not, so clicking the Deal Agreed header —
 * which switches to the list — filtered on the narrow status and showed
 * "0 influencers" for a column that had just rendered cards.
 */
const matchesColumnStatus = (pipelineStatus: string, columnStatus: string) =>
  columnStatus === "Deal Agreed"
    ? pipelineStatus === "Deal Agreed" || pipelineStatus === "For Order Creation"
    : pipelineStatus === columnStatus

/**
 * The column title a status is shown as on the board.
 *
 * The same lookup the bulk move already did inline, named so every message
 * about a stage reads the label the user is actually looking at rather than
 * the raw status string. Falls back to the status itself, which is what the
 * inline version did.
 */
const getStatusTitle = (status: string) =>
  columns.find((c) => c.status === status)?.title ?? status

const isHardPass = (inf: PipelineInfluencer) =>
  inf.pipelineStatus === "Not Interested" && declineBucket(inf.niReason) === "hard"

const getStatusColor = (status: string) => {
  const col = columns.find((c) => c.status === status)
  if (!col) return "bg-gray-100 text-gray-700 border-gray-300"
  const map: Record<string, string> = {
    "bg-yellow-400": "bg-yellow-100 text-yellow-800 border-yellow-300",
    "bg-orange-400": "bg-orange-100 text-orange-800 border-orange-300",
    "bg-blue-400":   "bg-blue-100 text-blue-800 border-blue-300",
    "bg-green-500":  "bg-green-100 text-green-800 border-green-300",
    "bg-[#1FAE5B]":  "bg-emerald-100 text-emerald-800 border-emerald-300",
    "bg-red-500":    "bg-red-100 text-red-800 border-red-300",
  }
  return map[col.color] ?? "bg-gray-100 text-gray-700 border-gray-300"
}

const getOptionDotColor = (status: string) => columns.find((c) => c.status === status)?.color ?? "bg-gray-400"
const getAvatarColor    = (name: string) => {
  const colors = ["bg-pink-500","bg-purple-500","bg-indigo-500","bg-blue-500","bg-cyan-500","bg-teal-500","bg-green-500","bg-yellow-500","bg-orange-500","bg-red-500","bg-rose-500"]
  return colors[name.charCodeAt(0) % colors.length]
}

// ─── Sequential pipeline ──────────────────────────────────────────────────────
// The rule itself now lives in lib/pipeline-transitions.ts, shared with the
// Influencer Details dropdown and — crucially — with the PATCH route, so the
// board, the panel and the server cannot disagree about what is allowed.
//
// It used to live only here, which is exactly how the dropdown was able to
// bypass it: the panel listed all six stages and called straight through.
//
// SUGGESTED, not allowed: the card shows the obvious next step (one forward,
// plus declining), while the dropdowns offer every permitted move and
// isTransitionAllowed decides what is actually permitted. Pointing this at
// allowedTransitions would put a button for every stage on every card.
const getNextStages = suggestedTransitions

// ─── Helpers ──────────────────────────────────────────────────────────────────
const MONTHS = ["Nov", "Dec", "Jan", "Feb", "Mar", "Apr"]

function influencerToPartner(inf: PipelineInfluencer, brandId?: string): Partner {
  const nameParts = inf.influencer?.split(" ") || [""]
  const firstName = nameParts[0] || inf.handle?.slice(0, 6) || ""
  const lastName  = nameParts.slice(1).join(" ") || ""
  return {
    id:           inf.id as any,
    handle:       inf.handle || "",
    firstName,
    lastName,
    birthday:     "",
    // No Instagram default: the stored platform is carried as-is, so a row
    // with no platform reads as having none instead of claiming one it does
    // not have (which also mis-sorted it under the Brand Partners platform
    // filter).
    plat:         inf.platform || "",
    niche:        inf.niche || "",
    gend:         inf.gender || "",
    loc:          inf.location || "",
    tier:         "",
    tierOverride: null,
    onRet:        false,
    retFee:       0,
    defComm:      inf.commissionRate ?? 0,
    commSt:       inf.pipelineStatus || "Pending",
    clicks:       inf.clicks || 0,
    cvr:          inf.clicks > 0 ? (inf.salesCount / inf.clicks) * 100 : 0,
    sales:        inf.salesCount || 0,
    aov:          inf.salesCount > 0 ? inf.gmv / inf.salesCount : 0,
    rev:          inf.gmv || 0,
    fol:          inf.followerCount,
    eng:          parseFloat(inf.engagementRate) || 0,
    avgV:         inf.avgViews ?? 0,
    avg_likes:    inf.avgLikes,
    avg_comments: inf.avgComments,
    avg_views:    inf.avgViews,
    gmv:          inf.gmv || 0,
    affiliate_id: inf.affiliateId,
    ref_code:     inf.refCode,
    coupon:       inf.coupon,
    spark_ads:    inf.sparkAds,
    affiliate_link: inf.affiliateLink,
    added:        inf.createdAt ? new Date(inf.createdAt) : new Date(),
    prods:        [],
    prodCost:     0,
    feesPaid:     inf.feesPaid ?? 0,
    commPaid:     0,
    totalSpend:   inf.feesPaid ?? 0,
    roi_val:      0,
    roas_val:     0,
    monthly:      MONTHS.map((m) => ({ month: m, posts: 0, clicks: 0, rev: 0, eng: 0, sales: 0 })),
    ppm:          0,
    hClicks:      0,
    hSales:       0,
    hRev:         0,
    hCVR:         0,
    hPosts:       0,
    email:              inf.email || null,
    // The avatar the Influencer List persisted on the Influencer record; the
    // pipeline route already returns it, it just was not carried across.
    profileImageUrl:    inf.profileImageUrl,
    brandId:            brandId,
    brandInfluencerId:  inf.id,
    collabType:         inf.collabType,
    collab:             inf.collab ?? null,
    usageRights:        inf.usageRights ?? null,
    usageRightsPeriod:  inf.usageRightsPeriod ?? "",
    notes:              inf.notes,
    agreedRate:         inf.agreedRate,
    internalRating:     inf.internalRating,
    likesCount:         inf.likesCount,
    commentsCount:      inf.commentsCount,
    viewsCount:         inf.viewsCount,
    orderStatus:        inf.orderStatus,
    campaignName:       inf.campaignName,
    contactStatus:      inf.contactStatus,
  }
}

// ─── Tag Multi-Select ─────────────────────────────────────────────────────────
interface TagSelectProps {
  label: string
  options: string[]
  selected: string[]
  onChange: (values: string[]) => void
  colorClass?: string
  /** "wrap" flows chips in a row; "grid" keeps them in even columns so a long
   *  option list doesn't read as one crowded block. */
  layout?: "wrap" | "grid"
}

function TagSelect({ label, options, selected, onChange, colorClass = "bg-[#1FAE5B]/10 text-[#0F6B3E] border-[#1FAE5B]/30", layout = "wrap" }: TagSelectProps) {
  const toggle = (option: string) => {
    if (selected.includes(option)) {
      onChange(selected.filter((s) => s !== option))
    } else {
      onChange([...selected, option])
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <label className="text-xs font-medium text-gray-600">{label}</label>
        {selected.length > 0 && (
          <button
            onClick={() => onChange([])}
            className="text-[10px] text-gray-400 hover:text-gray-600 transition underline underline-offset-2"
          >
            Clear
          </button>
        )}
      </div>
      <div className={layout === "grid" ? "grid grid-cols-2 sm:grid-cols-3 gap-2" : "flex flex-wrap gap-1.5"}>
        {options.map((option) => {
          const isSelected = selected.includes(option)
          return (
            <button
              key={option}
              onClick={() => toggle(option)}
              aria-pressed={isSelected}
              className={`rounded-full text-xs border transition-all font-medium focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] focus:ring-offset-1 ${
                layout === "grid"
                  ? "h-8 px-2 flex items-center justify-center text-center min-w-0"
                  : "px-2.5 py-1"
              } ${
                isSelected
                  ? `${colorClass} border-transparent`
                  : "bg-gray-50 text-gray-500 border-gray-200 hover:border-gray-300 hover:bg-gray-100"
              }`}
            >
              {isSelected && (
                <span className="mr-1 text-[9px] flex-shrink-0">✓</span>
              )}
              <span className={layout === "grid" ? "truncate" : ""}>{option}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ─── Collaboration Type Modal ─────────────────────────────────────────────────
// Now fires when moving TO "Deal Agreed" — user picks collab type first, THEN it moves
interface CollabTypeModalProps {
  influencer: PipelineInfluencer
  /** agreedRate with Paid; commissionRate (%) with Affiliate. */
  onConfirm: (collabType: CollabType, deal: DealInput, addons: CollabAddons, usageRights: UsageRightsAnswer | undefined, usageRightsPeriod: UsageRightsPeriod | undefined, agreedRate?: number, commissionRate?: number) => void
  onCancel: () => void
  /** Set when the modal drives a bulk move — one collab type applies to all. */
  bulkCount?: number
}

function CollabTypeModal({ influencer, onConfirm, onCancel, bulkCount }: CollabTypeModalProps) {
  const [selectedType, setSelectedType] = useState<CollabType | null>(() =>
    !bulkCount && COLLAB_TYPES.some((c) => c.id === influencer.collabType) ? (influencer.collabType as CollabType) : null
  )
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onCancel])
  // Platforms + posts required by format (INS-042/036). The creator's own
  // platform starts ticked; no format has a default count.
  const [deal, setDeal] = useState<DealInput>(() => {
    const own = bulkCount ? null : dealPlatformFor(influencer.platform)
    return { platforms: own ? [own] : [], posts: {} }
  })
  const initials = influencer.influencer.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase()

  const selectedCollab = COLLAB_TYPES.find((c) => c.id === selectedType)
  const needsPosts = selectedType !== null && dealNeedsPosts(selectedType)
  const dealBlocked = selectedType ? dealBlockReason(deal, needsPosts) : null

  // Add-ons on top of the type (basic version until INS-044/045). Hidden for
  // Seeding, which never has any.
  const [paid, setPaid] = useState(() => !bulkCount && influencer.collab?.paid === true)
  const [affiliate, setAffiliate] = useState<AffiliateMethod | null>(() => (bulkCount ? null : influencer.collab?.affiliate ?? null))
  const showAddons = selectedType !== null && selectedType !== "seeding"

  // Usage rights (INS-039): a required Yes / No for Gifting, nothing
  // pre-selected. UGC is always Yes; Seeding isn't asked.
  const [rights, setRights] = useState<UsageRightsAnswer | null>(null)
  const usageRights: UsageRightsAnswer | undefined =
    selectedType === "ugc" ? "granted" : selectedType && asksUsageRights(selectedType) ? rights ?? undefined : undefined
  const rightsMissing = selectedType !== null && asksUsageRights(selectedType) && rights === null
  // "For how long?" (INS-040), only with Yes. Default: not discussed yet.
  const [period, setPeriod] = useState<UsageRightsPeriod>("")
  const usageRightsPeriod = usageRights === "granted" ? period : undefined
  const addons: CollabAddons = showAddons ? { paid, affiliate } : { paid: false, affiliate: null }

  // Flat fee: required for paid types; not asked on bulk moves.
  const [flatFee, setFlatFee] = useState(influencer.agreedRate ? String(influencer.agreedRate) : "")
  const [feeTouched, setFeeTouched] = useState(false)
  const needsFee = !bulkCount && addons.paid
  const parsedFee = Number(flatFee.replace(/[$,\s]/g, ""))
  const feeValid = flatFee.trim() !== "" && Number.isFinite(parsedFee) && parsedFee > 0

  const [commission, setCommission] = useState(influencer.commissionRate != null ? String(influencer.commissionRate) : "")
  const needsCommission = !bulkCount && addons.affiliate !== null
  const parsedCommission = Number(commission.replace(/[%\s]/g, ""))
  const commissionBlank = commission.trim() === ""
  const commissionValid = commissionBlank || (Number.isFinite(parsedCommission) && parsedCommission >= 0 && parsedCommission <= 100)

  // Why "Move to Post Tracker" is blocked, shown in the footer.
  const blockedReason = !selectedType
    ? "Choose a collaboration type to continue"
    : dealBlocked
      ?? (rightsMissing ? "Answer usage rights (Yes or No) to continue"
      : needsFee && !feeValid ? "Enter the fee amount to continue"
      : needsCommission && !commissionValid ? "Enter a commission between 0 and 100% to continue"
      : null)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4" onClick={onCancel}>
      <div className="bg-white rounded-2xl shadow-2xl w-[760px] max-w-[calc(100vw-2rem)] max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-start justify-between px-4 sm:px-6 pt-5 sm:pt-6 pb-4 border-b border-gray-100">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Select Collaboration Type</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              {bulkCount
                ? `Choose the collaboration type to apply to all ${bulkCount} selected influencers and move them to Post Tracker.`
                : "Choose the collaboration type to mark this deal agreed and move it to Post Tracker."}
            </p>
          </div>
          <button onClick={onCancel} className="text-gray-400 hover:text-gray-600 transition ml-4 mt-0.5">
            <IconX size={18} />
          </button>
        </div>

        {/* Influencer Info */}
        <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-2">
          <div className="flex flex-wrap items-center gap-3 bg-gray-50 rounded-xl px-3 sm:px-4 py-3 border border-gray-100">
            {bulkCount ? (
              <>
                <div className="w-10 h-10 rounded-full bg-green-100 flex items-center justify-center text-green-600 font-semibold text-sm">{bulkCount}</div>
                <div>
                  <p className="text-sm font-semibold text-gray-900">{bulkCount} influencers selected</p>
                  <p className="text-xs text-gray-500">The collaboration type below applies to all of them</p>
                </div>
              </>
            ) : (
              <>
                {influencer.profileImageUrl ? (
                  <ProfilePicture src={influencer.profileImageUrl} name={influencer.influencer} handle={influencer.handle} size={40} />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-green-100 flex items-center justify-center text-green-600 font-semibold text-sm">{initials}</div>
                )}
                <div>
                  <p className="text-sm font-semibold text-gray-900">{influencer.influencer}</p>
                  <p className="text-xs text-gray-500">{influencer.instagramHandle}</p>
                </div>
              </>
            )}
            {selectedCollab && (
              <div className="ml-auto text-right">
                <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Selected Collaboration</p>
                <div className="flex items-center justify-end gap-2 mt-0.5">
                  <span className={`w-2 h-2 rounded-full ${selectedCollab.dotColor}`} />
                  <span className="text-sm font-semibold text-gray-900">{selectedCollab.title}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Collaboration Types Grid */}
        <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Collaboration Type</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
            {COLLAB_TYPES.map((type) => (
              <button
                key={type.id}
                onClick={() => setSelectedType(type.id)}
                className={`flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all ${
                  selectedType === type.id
                    ? type.selectedColor
                    : `${type.color} ${type.hoverColor}`
                }`}
              >
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
                  selectedType === type.id ? "bg-white" : "bg-white/70"
                }`}>
                  {type.icon}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-gray-900">{type.title}</p>
                  <p className="text-[11px] text-gray-500 mt-0.5 leading-snug">{type.description}</p>
                </div>
                {selectedType === type.id && (
                  <div className={`w-2.5 h-2.5 rounded-full ${type.dotColor} flex-shrink-0 mt-1.5`} />
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Platforms and posts required by format — Post Tracker counts the
            creator's progress against these (lib/deal-posts). */}
        {selectedType && (
          <DealPostsEditor value={deal} onChange={setDeal} needsPosts={needsPosts} ugc={isUgcDeal(selectedType)} />
        )}

        {selectedType && selectedType !== "seeding" && (
          <div className="px-4 sm:px-6 pt-2 pb-4">
            <div className="flex items-center gap-2 mb-1">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Usage rights</p>
              {rightsMissing && (
                <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-1.5 py-px">Required</span>
              )}
            </div>
            <p className="text-[11px] text-gray-500 mb-2.5">{USAGE_RIGHTS_LINE}</p>
            {selectedType === "ugc" ? (
              <p className="text-xs font-medium text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-2 inline-block" title={USAGE_RIGHTS_YES_TIP}>
                ✓ Yes, with usage rights · always included with UGC
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {([["granted", "Yes, with usage rights", USAGE_RIGHTS_YES_TIP], ["not_granted", "No usage rights", USAGE_RIGHTS_NO_TIP]] as const).map(([value, label, tip]) => (
                  <button
                    key={value}
                    type="button"
                    title={tip}
                    aria-pressed={rights === value}
                    onClick={() => setRights(value)}
                    className={`px-3 h-9 rounded-lg border text-xs font-medium transition ${
                      rights === value ? "border-green-500 bg-green-50 text-green-700" : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
                    }`}
                  >
                    {rights === value ? "✓ " : ""}{label}
                  </button>
                ))}
              </div>
            )}
            {usageRights === "granted" && (
              <label className="flex flex-wrap items-center gap-2 mt-3 text-xs text-gray-600">
                <span className="font-semibold">For how long?</span>
                <span className="relative inline-flex items-center">
                  <select
                    value={period}
                    onChange={(e) => setPeriod(e.target.value as UsageRightsPeriod)}
                    className="appearance-none h-8 pl-3 pr-7 text-xs font-medium text-gray-700 bg-white border border-gray-200 rounded-lg cursor-pointer hover:border-gray-300 focus:outline-none focus:border-green-500"
                  >
                    {USAGE_RIGHTS_PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                  <IconChevronDown size={14} className="pointer-events-none absolute right-2 text-gray-400" />
                </span>
                <span className="text-[11px] text-gray-400">Counted from the post or content-received date. We alert you 7 days before it ends.</span>
              </label>
            )}
          </div>
        )}

        {showAddons && (
          <div className="px-4 sm:px-6 pt-2 pb-4">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Add-ons <span className="normal-case tracking-normal font-normal text-gray-400">· optional</span></p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${paid ? "border-green-500 bg-green-50" : "border-gray-200 bg-white hover:border-gray-300"}`}>
                <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} className="mt-0.5 accent-green-600" />
                <span>
                  <span className="block text-sm font-semibold text-gray-900">Paid</span>
                  <span className="block text-[11px] text-gray-500 mt-0.5">Flat fee on top.</span>
                </span>
              </label>
              <div className={`p-3 rounded-xl border transition ${affiliate ? "border-green-500 bg-green-50" : "border-gray-200 bg-white"}`}>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input type="checkbox" checked={affiliate !== null} onChange={(e) => setAffiliate(e.target.checked ? "link" : null)} className="mt-0.5 accent-green-600" />
                  <span>
                    <span className="block text-sm font-semibold text-gray-900">Affiliate</span>
                    <span className="block text-[11px] text-gray-500 mt-0.5">Earns a commission on each sale.</span>
                  </span>
                </label>
                {affiliate !== null && (
                  <div className="flex flex-wrap gap-1.5 mt-2 pl-6">
                    {AFFILIATE_METHODS.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setAffiliate(m.id)}
                        aria-pressed={affiliate === m.id}
                        className={`px-2 h-6 rounded-md border text-[11px] font-medium ${affiliate === m.id ? "border-green-600 bg-white text-green-700" : "border-gray-200 bg-white text-gray-500 hover:border-gray-300"}`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {(needsFee || needsCommission) && (
          <div className="px-4 sm:px-6 pt-2 pb-4">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Payment</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {needsFee && (
                <div>
                  <p className="text-[11px] font-semibold text-gray-600 mb-1.5">Flat fee (agreed rate)</p>
                  <div className={`flex items-center gap-2 h-9 px-3 bg-white border rounded-lg ${feeTouched && !feeValid ? "border-red-300" : "border-gray-200 focus-within:border-green-500"}`}>
                    <span className="text-xs font-semibold text-gray-400">$</span>
                    <input
                      value={flatFee}
                      inputMode="decimal"
                      placeholder="e.g. 500"
                      onChange={(e) => setFlatFee(e.target.value)}
                      onBlur={() => setFeeTouched(true)}
                      className="flex-1 min-w-0 text-xs text-gray-700 bg-transparent focus:outline-none"
                    />
                  </div>
                  <p className={`text-[11px] mt-1.5 ${feeTouched && !feeValid ? "text-red-500" : "text-gray-400"}`}>
                    {feeTouched && !feeValid ? "Enter the flat fee agreed with the influencer." : "Required. Used for spend and ROAS."}
                  </p>
                </div>
              )}
              {needsCommission && (
                <div>
                  <p className="text-[11px] font-semibold text-gray-600 mb-1.5">Commission rate</p>
                  <div className={`flex items-center gap-2 h-9 px-3 bg-white border rounded-lg ${commissionValid ? "border-gray-200 focus-within:border-green-500" : "border-red-300"}`}>
                    <input
                      value={commission}
                      inputMode="decimal"
                      placeholder="e.g. 10"
                      onChange={(e) => setCommission(e.target.value)}
                      className="flex-1 min-w-0 text-xs text-gray-700 bg-transparent focus:outline-none"
                    />
                    <span className="text-xs font-semibold text-gray-400">%</span>
                  </div>
                  <p className={`text-[11px] mt-1.5 ${commissionValid ? "text-gray-400" : "text-red-500"}`}>
                    {commissionValid ? "Optional. Commission per sale." : "Enter a percentage between 0 and 100."}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="sticky bottom-0 z-10 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 px-4 sm:px-6 py-3 sm:py-4 border-t border-gray-100 bg-gray-50 rounded-b-2xl">
          <p className={`text-[11px] ${blockedReason ? "text-amber-600 font-medium" : "text-gray-400"}`}>
            {blockedReason ?? "This marks the deal agreed and moves the influencer to Post Tracker"}
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              onClick={onCancel}
              className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700 rounded-lg border border-gray-200 hover:bg-gray-50 transition bg-white"
            >
              Cancel
            </button>
            <button
              onClick={() => selectedType && onConfirm(
                selectedType,
                deal,
                addons,
                usageRights,
                usageRightsPeriod,
                needsFee ? parsedFee : undefined,
                needsCommission && !commissionBlank ? parsedCommission : undefined,
              )}
              disabled={Boolean(blockedReason)}
              title={blockedReason ?? undefined}
              className="px-4 sm:px-6 py-2 text-sm font-medium text-white bg-green-500 rounded-lg hover:bg-green-600 transition disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 whitespace-nowrap"
            >
              <IconArrowRight size={14} />
              Move to Post Tracker
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Pipeline Card ────────────────────────────────────────────────────────────
// Off-screen list items are skipped by the browser's own layout and paint pass
// (`content-visibility: auto`), with `contain-intrinsic-size` standing in for
// their height so the scrollbar geometry stays honest.
//
// Containment rather than JS windowing, deliberately: every item stays in the
// DOM, so dnd-kit keeps its drag sources and drop targets, find-in-page still
// works, and no interaction, measurement or markup changes — only the work the
// browser does for items nobody is looking at.
const OFFSCREEN_SKIP: CSSProperties = {
  contentVisibility: "auto",
  containIntrinsicSize: "auto 178px",
}

/** Auto outreach status: scheduled or failed, first email or follow-up. */
function AutoOutreachChip({ biId, status, canAct }: { biId: string; status: NonNullable<PipelineInfluencer["autoOutreach"]>; canAct: boolean }) {
  const brandId = useSearchParams().get("brandId")
  const [done, setDone] = useState<"cancelled" | "retrying" | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const isFollowUp = status.state === "followup" || status.state === "followup_failed"
  const failed = (status.state === "failed" || status.state === "followup_failed") && done !== "retrying"
  const what = isFollowUp ? `Follow-up ${status.step ?? 1}` : "Outreach"

  const act = async (e: React.MouseEvent, kind: "cancel" | "retry") => {
    e.stopPropagation()
    if (!brandId || busy) return
    const action = isFollowUp ? (`${kind}_followups` as const) : kind
    setBusy(true)
    setError("")
    try {
      const res = await fetch(`/api/brand/${brandId}/auto-outreach/queue/${status.logId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "Please try again.")
      setDone(kind === "cancel" ? "cancelled" : "retrying")
      // Keep the cached board in step, or a repaint from it brings the old status back.
      setPipelineOutreachStatus(
        brandId,
        biId,
        kind === "cancel"
          ? null
          : { ...status, state: isFollowUp ? "followup" : "scheduled", sendAfter: new Date().toISOString(), error: undefined }
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : "Please try again.")
    } finally {
      setBusy(false)
    }
  }

  const chip = "inline-flex items-center gap-1 h-5 px-2 text-[10px] font-medium rounded-full border"
  const link = "text-[10px] font-medium underline underline-offset-2 disabled:opacity-50"
  if (done === "cancelled") {
    return <p className="mt-1.5 text-[10px] text-gray-500">{isFollowUp ? "Follow-ups cancelled" : "Outreach cancelled"}</p>
  }

  const at = new Date(status.sendAfter)
  const when = isFollowUp
    ? at > new Date()
      ? `on ${at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}`
      : "sending soon"
    : at > new Date()
      ? `at ${at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
      : "sending soon"

  return (
    <div className="mt-1.5" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-1.5 flex-wrap">
        {failed ? (
          <span className={`${chip} text-red-700 bg-red-50 border-red-200`} title={status.error}>{what} failed</span>
        ) : (
          <span className={`${chip} text-sky-700 bg-sky-50 border-sky-200`}>
            {done === "retrying" ? `${what} retrying` : `${what} ${when}`}
          </span>
        )}
        {canAct && !done && (
          failed ? (
            <button type="button" className={`${link} text-red-700`} disabled={busy} onClick={(e) => act(e, "retry")}>Retry</button>
          ) : (
            <button
              type="button"
              className={`${link} text-gray-600`}
              disabled={busy}
              title={isFollowUp ? "Stops all remaining follow-ups for this influencer" : undefined}
              onClick={(e) => act(e, "cancel")}
            >
              Cancel
            </button>
          )
        )}
      </div>
      {failed && status.error && <p className="mt-1 text-[10px] text-red-600 leading-snug break-words">{status.error}</p>}
      {error && <p className="mt-1 text-[10px] text-red-600">{error}</p>}
    </div>
  )
}

function PipelineCardBase({ influencer, onOpenSidebar, onStatusChange, canApproveInfluencers }: {
  influencer: PipelineInfluencer
  onOpenSidebar: (inf: PipelineInfluencer) => void
  onStatusChange: (id: string, newStatus: string) => void
  canApproveInfluencers: boolean
}) {
  // See getNextStages: one forward step plus declining for the active stages,
  // ["For Outreach"] to reopen a declined row, [] for For Order Creation.
  const nextStages = getNextStages(influencer.pipelineStatus)
  // Only "For Order Creation" now — a declined row keeps its buttons so it can
  // be put back into the funnel from the card itself.
  const terminal   = isTerminal(influencer.pipelineStatus)

  return (
    <div style={OFFSCREEN_SKIP} className={`bg-white border rounded-lg p-2.5 hover:shadow-md transition-shadow ${
      influencer.pipelineStatus === "Not Interested"      ? "border-red-100 bg-red-50/30"     :
      influencer.pipelineStatus === "For Order Creation"  ? "border-emerald-100 bg-emerald-50/30" :
      "border-gray-200"
    }`}>
      <div className="cursor-pointer" onClick={() => onOpenSidebar(influencer)}>
        {/* Avatar + name/handle. The image is the permanent Cloudinary URL the
            Influencer List persisted on the Influencer record, already carried
            in this row by the pipeline payload — nothing extra is fetched or
            uploaded here. ProfilePicture supplies the initials fallback. */}
        <div className="flex items-center gap-2 mb-1.5">
          <ProfilePicture
            src={influencer.profileImageUrl ?? undefined}
            name={influencer.influencer}
            handle={influencer.handle}
            size={28}
          />
          <div className="flex flex-col text-[13px] leading-tight min-w-0">
            <span className="truncate font-medium text-gray-900">{influencer.influencer}</span>
            <span className="truncate text-[11px] text-gray-500">@{influencer.handle}</span>
          </div>
        </div>
        {/* Compact info line — platform icon (name on hover), followers,
            engagement and location share one row instead of two. */}
        <div className="flex items-center gap-1.5 text-[11px] text-gray-500 min-w-0">
          <span title={getPlatformLabel(influencer.platform) || undefined} className="inline-flex shrink-0 items-center">
            <PlatformIcon platform={influencer.platform} size={13} className="shrink-0" />
          </span>
          <span className="shrink-0">{influencer.followers || "—"}</span>
          <span className="shrink-0 text-gray-300">·</span>
          <span className="shrink-0">{influencer.engagementRate || "—"} eng</span>
          <span className="shrink-0 text-gray-300">·</span>
          <span className="flex min-w-0 items-center gap-0.5">
            <IconLocation size={10} className="shrink-0" /><span className="truncate">{influencer.location || "—"}</span>
          </span>
        </div>

        {/* NI reason pill, plus the free-text note when there is one.
            The note only ever accompanies an "Others" decline, so nothing is
            rendered for the predefined reasons that explain themselves. */}
        {influencer.pipelineStatus === "Not Interested" && influencer.niReason && (
          <div className="mt-1.5">
            <div className="text-[10px] text-red-500 bg-red-50 rounded-full px-2 py-0.5 inline-block font-medium">
              {influencer.niReason}
            </div>
            {influencer.declineNotes && (
              <p className="mt-1 text-[10px] text-gray-500 leading-snug break-words">
                {influencer.declineNotes}
              </p>
            )}
          </div>
        )}

        {/* ── Status row ──────────────────────────────────────────────────────
            "In Post Tracker" and the collaboration/payment type (Paid, Gifting,
            Affiliate, UGC — whatever the Pipeline's Deal Agreed step stored on
            this row) share ONE row now. They used to be two stacked blocks,
            each with its own mt-2, so a card that had both was 2 rows taller
            than a card that had one. Both badges keep their own styling; the
            row's `mt-2` and `gap-1.5` replace their individual margins, and it
            renders only when at least one of them has something to show. */}
        {(() => {
          const inPostTracker = influencer.pipelineStatus === "For Order Creation"
          // Deal Agreed now cascades straight to For Order Creation on confirm,
          // but legacy rows can still rest at Deal Agreed.
          const collabType =
            (influencer.pipelineStatus === "For Order Creation" || influencer.pipelineStatus === "Deal Agreed") &&
            influencer.collabType
              ? COLLAB_TYPES.find((c) => c.id === influencer.collabType)
              : undefined
          // Title shows the add-ons too, e.g. "Gifting · Paid".
          const collab = collabType && { ...collabType, title: collabLabel(influencer.collab ?? { type: collabType.id, paid: false, affiliate: null }) }

          const deal = collab ? formatDealRate(influencer.agreedRate, influencer.commissionRate) : "—"
          if (!inPostTracker && !collab) return null

          const chip = "inline-flex items-center gap-1 h-5 px-2 text-[10px] font-medium rounded-full border [&_svg]:w-2.5 [&_svg]:h-2.5 [&_svg]:flex-shrink-0"
          return (
            <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
              {inPostTracker && (
                <span className={`${chip} text-green-700 bg-green-50 border-green-200`}>
                  <IconPackage size={10} />
                  In Post Tracker
                </span>
              )}
              {collab && (
                <span className={`${chip} ${collab.color.split(" ")[0]} ${collab.color.split(" ")[1]}`}>
                  {collab.icon}
                  {collab.title}
                </span>
              )}
              {deal !== "—" && (
                <span className={`${chip} text-gray-700 bg-gray-50 border-gray-200`} title="Flat fee + commission per sale">
                  {deal}
                </span>
              )}
            </div>
          )
        })()}

        {influencer.autoOutreach &&
          (influencer.autoOutreach.state.startsWith("followup")
            ? influencer.pipelineStatus === "Contacted"
            : influencer.pipelineStatus === "For Outreach") && (
          <AutoOutreachChip biId={influencer.id} status={influencer.autoOutreach} canAct={canApproveInfluencers} />
        )}
      </div>

      {/* Quick-move buttons — only for non-terminal cards.
          Solid StageActionButton, shared with the Post Tracker board. The
          destination comes from getNextStages, so the tooltip always names the
          stage this card would actually land in rather than a fixed string. */}
      {nextStages.length > 0 && !terminal && (
        <div className="flex gap-1.5 mt-2 pt-1.5 border-t border-gray-100 flex-wrap">
          {/* The hand-over to Post Tracker, on the one stage it starts from.
              Dropping a card on the Deal Agreed column used to trigger this
              cascade implicitly, which left the row at the terminal
              "For Order Creation" stage while the board still drew it under
              Deal Agreed — it looked moved, but could never be moved again.
              Deal Agreed is now an ordinary reversible stage and the cascade
              is this explicit button, so the step is deliberate and the card
              stays draggable until it is taken. Routed through the same
              onStatusChange → collab modal path the For Order Creation column
              uses, so the modal, its copy and the resulting write are all
              unchanged. */}
          {influencer.pipelineStatus === "Deal Agreed" && (
            <StageActionButton
              destination="For Order Creation"
              label="Move influencer to Post Tracker"
              tone="forward"
              disabled={!canApproveInfluencers}
              disabledReason="Only Owners and Managers can approve influencers"
              icon={<IconPackage size={11} className="flex-shrink-0" />}
              onClick={(e) => { e.stopPropagation(); if (!canApproveInfluencers) return; onStatusChange(influencer.id, "For Order Creation") }}
            />
          )}
          {nextStages.map((stage) => (
            <StageActionButton
              key={stage}
              destination={stage}
              label={`Move influencer to ${stage}`}
              tone={stage === "Not Interested" ? "dangerSubtle" : "forward"}
              disabled={!canApproveInfluencers}
              disabledReason="Only Owners and Managers can approve influencers"
              icon={stage === "Not Interested"
                ? <IconX size={11} className="flex-shrink-0" />
                : <IconArrowRight size={11} className="flex-shrink-0" />}
              onClick={(e) => { e.stopPropagation(); if (!canApproveInfluencers) return; onStatusChange(influencer.id, stage) }}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Compared on the fields a card actually renders. Without this, one keystroke in
 * the search box re-rendered every card in every column.
 */
const PipelineCard = memo(PipelineCardBase, (prev, next) =>
  prev.influencer === next.influencer &&
  prev.canApproveInfluencers === next.canApproveInfluencers &&
  prev.onOpenSidebar === next.onOpenSidebar &&
  prev.onStatusChange === next.onStatusChange
)

// ─── Portal StatusDropdown ────────────────────────────────────────────────────
function StatusDropdown({ currentStatus, onStatusChange, canApproveInfluencers }: { currentStatus: string; onStatusChange: (s: string) => void; canApproveInfluencers: boolean }) {
  const [isOpen, setIsOpen] = useState(false)
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({})
  const [mounted, setMounted] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => { setMounted(true) }, [])

  useEffect(() => {
    if (!isOpen || !buttonRef.current) return
    const rect = buttonRef.current.getBoundingClientRect()
    const dropdownHeight = 300, dropdownWidth = 200
    const spaceBelow = window.innerHeight - rect.bottom
    const spaceRight = window.innerWidth - rect.left
    const top  = spaceBelow >= dropdownHeight ? rect.bottom + 4 : rect.top - dropdownHeight - 4
    const left = spaceRight >= dropdownWidth  ? rect.left       : rect.right - dropdownWidth
    // Never narrower than the trigger, so the open menu lines up with it
    setDropdownStyle({ position: "fixed", top: Math.max(8, top), left: Math.max(8, left), zIndex: 9999, minWidth: Math.max(dropdownWidth, rect.width) })
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return
    const handler = (e: MouseEvent) => {
      const target = e.target as Node
      if (buttonRef.current && !buttonRef.current.contains(target)) {
        const portalEl = document.getElementById("status-dropdown-portal")
        if (!portalEl || !portalEl.contains(target)) setIsOpen(false)
      }
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [isOpen])

  // Only the stages this row may actually move to, plus the one it is in.
  // This offered every visible column, so the list view presented the same
  // stage-skipping jumps the Details panel did. handleStatusUpdate would now
  // refuse them anyway — but offering a move only to reject it is worse than
  // not offering it.
  const allowed = allowedTransitions(currentStatus)
  const visibleColumns = columns.filter(
    (c) => c.visible && (c.status === currentStatus || allowed.includes(c.status))
  )

  const dropdown = isOpen ? (
    <div id="status-dropdown-portal" style={dropdownStyle} className="bg-white border border-gray-200 rounded-lg shadow-xl overflow-hidden">
      {visibleColumns.map((col, index) => {
        const isCurrent = currentStatus === col.status
        return (
          <div key={col.status}
            onMouseDown={(e) => {
              e.stopPropagation(); e.preventDefault()
              // Re-selecting the current stage is a no-op, not a move.
              if (!isCurrent) onStatusChange(col.status)
              setIsOpen(false)
            }}
            className={`px-3 py-2 text-xs flex items-center gap-2 ${isCurrent ? "cursor-default bg-gray-50 font-semibold" : "cursor-pointer hover:bg-gray-50"} ${index !== visibleColumns.length - 1 ? "border-b border-gray-100" : ""}`}>
            <div className={`w-2 h-2 rounded-full flex-shrink-0 ${getOptionDotColor(col.status)}`} />
            <span className="text-gray-700 whitespace-nowrap">{col.title}</span>
          </div>
        )
      })}
      {visibleColumns.length <= 1 && (
        <div className="px-3 py-2 text-[11px] text-gray-400 border-t border-gray-100">
          No further moves from {currentStatus}.
        </div>
      )}
    </div>
  ) : null

  return (
    <>
      {/* Fixed width (sized to the longest status, "For Order Creation") so
          every row's dropdown lines up; `max-w-full` lets it shrink inside a
          narrow cell, where the label truncates rather than wrapping. */}
      <button ref={buttonRef}
        onClick={(e) => { e.stopPropagation(); if (!canApproveInfluencers) return; setIsOpen((p) => !p) }}
        disabled={!canApproveInfluencers}
        title={!canApproveInfluencers ? "Only Owners and Managers can approve influencers" : currentStatus}
        className={`inline-flex items-center justify-between gap-1 w-[150px] max-w-full px-2 py-1 rounded text-xs font-medium text-left whitespace-nowrap border ${getStatusColor(currentStatus)} ${!canApproveInfluencers ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}>
        <span className="truncate">{currentStatus}</span>
        <IconChevronDown size={12} className={`transition-transform flex-shrink-0 ${isOpen ? "rotate-180" : ""}`} />
      </button>
      {mounted && dropdown && typeof document !== "undefined"
        ? ReactDOM.createPortal(dropdown, document.body)
        : null}
    </>
  )
}

// ─── Droppable / Draggable ────────────────────────────────────────────────────
function DroppableColumn({ id, children, height }: { id: string; children: React.ReactNode; height?: number | null }) {
  const { setNodeRef, isOver } = useDroppable({ id })
  const isExit = id === "not-interested" || id === "for-order-creation"
  return (
    <div ref={setNodeRef}
      style={{ scrollSnapAlign: "start", height: height ?? undefined }}
      className={`flex flex-col gap-2.5 w-[min(78vw,200px)] sm:w-auto sm:min-w-[200px] sm:max-w-[340px] sm:grow sm:basis-[200px] flex-shrink-0 transition-all rounded-lg ${
        isOver ? (isExit ? "bg-red-50" : "bg-gray-50") : ""
      }`}>
      {children}
    </div>
  )
}

function DraggableCard({ id, disabled, children }: { id: string; disabled?: boolean; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id, disabled })
  const style = transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes}
      title={disabled ? "Only Owners and Managers can approve influencers" : undefined}
      className={`${disabled ? "cursor-not-allowed opacity-60" : "cursor-grab active:cursor-grabbing"} ${isDragging ? "opacity-50" : ""}`}>
      {children}
    </div>
  )
}

// ─── Filter state type ────────────────────────────────────────────────────────
// Name/handle filtering lives in the global search bar only — the panel holds
// filters that search can't express.
interface FilterState {
  locations: string[]
  niches:    string[]
  stages:    string[]
  platforms: string[]
}

const EMPTY_FILTERS: FilterState = {
  locations: [],
  niches:    [],
  stages:    [],
  platforms: [],
}

// Every stage a row can hold, including the hidden "For Order Creation" column
// so list-view rows in that stage are still filterable.
// Only the columns the board shows (INS-006). "For Order Creation" is a hidden
// column: those cards are drawn under Deal Agreed as "In Post Tracker", and the
// Deal Agreed filter already includes them (matchesColumnStatus).
const STAGE_OPTIONS   = columns.filter((c) => c.visible).map((c) => c.status)

// ─── Main Page ────────────────────────────────────────────────────────────────
interface PipelinePageProps { brandId?: string }

export default function PipelinePage({ brandId }: PipelinePageProps) {
  const [view,                 setView]                 = useState<"Board" | "list">("Board")
  const [search,               setSearch]               = useState("")
  const [showSuccessMessage,   setShowSuccessMessage]   = useState<string | null>(null)
  // Every message used to render in the green success colour, including
  // "Failed to move …" and the permission refusals — a failure that looks like
  // a success. Same split the Post Tracker and Influencer List docks use:
  // green by default, red for an actual failure.
  const [toastType,            setToastType]            = useState<"success" | "error">("success")
  const [hardPassConfirm,      setHardPassConfirm]      = useState<{ rows: PipelineInfluencer[]; proceed: () => void } | null>(null)
  const [activeId,             setActiveId]             = useState<string | null>(null)
  const [sidebarOpen,          setSidebarOpen]          = useState(false)
  const [selectedPartner,      setSelectedPartner]      = useState<Partner | null>(null)
  const [selectedColumnStatus, setSelectedColumnStatus] = useState<string | null>(null)
  const [showFilterPanel,      setShowFilterPanel]      = useState(false)
  const [filters,              setFilters]              = useState<FilterState>(EMPTY_FILTERS)
  // The brand's own niches / locations — the lists added in the Influencers List.
  const { niches: brandNiches, locations: brandLocations } = useBrandTaxonomy(brandId ?? null)
  const [niModalInfluencer,    setNiModalInfluencer]    = useState<PipelineInfluencer | null>(null)
  const [pendingNiId,          setPendingNiId]          = useState<string | null>(null)
  const [sortOrder,            setSortOrder]            = useState<"newest"|"oldest">("newest")
  // Filters apply live; Cancel restores what was set when the panel opened.
  const filterSnapshot = useRef<{ filters: FilterState; sortOrder: "newest"|"oldest" } | null>(null)
  const cancelFilters = () => {
    if (filterSnapshot.current) { setFilters(filterSnapshot.current.filters); setSortOrder(filterSnapshot.current.sortOrder) }
    setShowFilterPanel(false)
  }

  // ── Collab type modal — fires when moving TO "Deal Agreed" ──
  const [collabModalInfluencer, setCollabModalInfluencer] = useState<PipelineInfluencer | null>(null)
  const [pendingCollabId,       setPendingCollabId]       = useState<string | null>(null)

  // ── Bulk selection (list view) ──────────────────────────────────────────────
  // Selection lives on brandInfluencer ids, not row indexes, so it survives
  // re-sorts, filter changes and scrolling. Rows hidden by a filter stay
  // selected — the toolbar count always reflects the true selection.
  const [selectedIds,       setSelectedIds]       = useState<Set<string>>(new Set())
  const [showBulkStageMenu, setShowBulkStageMenu] = useState(false)
  const [bulkBusy,          setBulkBusy]          = useState(false)
  const [bulkNiOpen,        setBulkNiOpen]        = useState(false)
  const [bulkCollabOpen,    setBulkCollabOpen]    = useState(false)
  const bulkMenuRef  = useRef<HTMLDivElement>(null)
  const bulkBtnRef   = useRef<HTMLButtonElement>(null)
  const selectAllRef = useRef<HTMLInputElement>(null)

  const { data: serverData, isLoading, error, hasGivenUp, updateStatus, lastUpdateError, isSaving, saveFailed, saveMessage, refetch } = usePipelineData(brandId)

  // Moves still inside their Undo window. Kept in state (to re-render the
  // board) and mirrored in a ref (for timers, unmount and pagehide flushes).
  const [pendingGroups, setPendingGroupsState] = useState<PendingGroup[]>([])
  const pendingRef = useRef<PendingGroup[]>([])
  const setPendingGroups = useCallback((next: PendingGroup[]) => {
    pendingRef.current = next
    setPendingGroupsState(next)
  }, [])
  const [undoToast, setUndoToast] = useState<{ key: number; message: string } | null>(null)
  const pendingKeySeq = useRef(0)

  // What the board renders: the saved rows with every pending move applied on
  // top, computed the same way the save itself will apply it. Everything below
  // reads `data`, so cards, columns, counts, the list and the profile panel
  // all show the move straight away.
  const data = useMemo(() => {
    if (pendingGroups.length === 0) return serverData
    const byId = new Map<string, PendingMove>()
    for (const g of pendingGroups) for (const m of g.moves) byId.set(m.id, m)
    return serverData.map((item) => {
      const m = byId.get(item.id)
      if (!m) return item
      const moved = withCollab(applyStatusChange(item, m.newStatus, m.extra?.niReason, m.extra?.collaborationType, m.extra?.declineNotes), m.extra?.collaborationType, m.extra?.addons)
      return m.extra?.agreedRate !== undefined ? { ...moved, agreedRate: m.extra.agreedRate } : moved
    })
  }, [serverData, pendingGroups])

  /**
   * The message for a move that failed.
   *
   * Prefers the server's own sentence — a 409 names the stage the row must
   * move through first, a 503 says the database is momentarily out of
   * connections and to retry — and falls back to the generic line only when
   * the request never reached the server (a network drop).
   */
  const moveFailureMessage = useCallback((who: string | undefined) =>
    lastUpdateError.current || `Failed to move ${who ?? "influencer"}`,
  [lastUpdateError])

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  const { canApproveInfluencers, loading: capabilitiesLoading } = useBrandCapabilities(brandId)
  const canApprove = !capabilitiesLoading && canApproveInfluencers

  // Column height is measured from the real viewport rather than a flat vh
  // guess, so each column's scrollbar appears only once it genuinely doesn't
  // fit — not before, not with dead space left over.
  //
  // Depends on `isLoading`: the board panel isn't in the DOM until it's false
  // (a BoardSkeleton renders in its place before then), so an empty-deps
  // effect would measure nothing during that phase and never fire again.
  const boardPanelRef = useRef<HTMLDivElement>(null)
  const [columnHeight, setColumnHeight] = useState<number | null>(null)

  useEffect(() => {
    function recomputeColumnHeight() {
      const panel = boardPanelRef.current
      if (!panel) return
      const top = panel.getBoundingClientRect().top
      // Tuned empirically against the real page — adjust if columns end up
      // clipped or leave dead space above the horizontal scrollbar.
      const RESERVED_BELOW_TOP = 48
      const available = window.innerHeight - top - RESERVED_BELOW_TOP
      setColumnHeight(Math.max(220, Math.round(available)))
    }
    recomputeColumnHeight()
    window.addEventListener("resize", recomputeColumnHeight)
    return () => window.removeEventListener("resize", recomputeColumnHeight)
  }, [isLoading])

  const toast = useCallback((msg: string, duration = 3000, type: "success" | "error" = "success") => {
    setToastType(type)
    setShowSuccessMessage(msg)
    setTimeout(() => setShowSuccessMessage(null), duration)
  }, [])

  // ── Undo window: commit / schedule / undo ─────────────────────────────────
  // Sends a pending group. Removing it from the overlay and updateStatus's own
  // optimistic write happen in the same tick, so the card does not flicker.
  // Saves for one row are queued in order (rowFetch), so a later move of the
  // same card is always sent after this one.
  const commitGroup = useCallback(async (group: PendingGroup, opts?: { keepalive?: boolean }) => {
    if (!pendingRef.current.some((g) => g.key === group.key)) return
    if (group.timer) clearTimeout(group.timer)
    setPendingGroups(pendingRef.current.filter((g) => g.key !== group.key))
    setUndoToast((t) => (t?.key === group.key ? null : t))
    const keepalive = opts?.keepalive

    if (!group.bulk) {
      for (const m of group.moves) {
        const ok = await updateStatus(m.id, m.newStatus, { ...m.extra, keepalive })
        if (!ok) toast(moveFailureMessage(m.name), 4000, "error")
      }
      return
    }

    const failedIds: string[] = []
    let moved = 0
    let cursor = 0
    const worker = async () => {
      while (cursor < group.moves.length) {
        const m = group.moves[cursor++]
        // Derived views are marked stale ONCE after the run, not per row.
        const ok = await updateStatus(m.id, m.newStatus, { ...m.extra, deferDerivedInvalidation: true, keepalive })
        if (ok) moved += 1
        else failedIds.push(m.id)
      }
    }
    setBulkBusy(true)
    await Promise.all(Array.from({ length: Math.min(BULK_CONCURRENCY, group.moves.length) }, worker))
    setBulkBusy(false)
    // The board's own entry is already correct from the optimistic writes.
    if (moved > 0 && brandId) invalidateInfluencerDerivedCaches(brandId, [pipelineCacheKey(brandId)])
    if (failedIds.length > 0) {
      // Re-select the failures so the user can retry them directly.
      setSelectedIds(new Set(failedIds))
      toast(`${moved} moved to ${group.stageTitle}, ${failedIds.length} failed — the failed ones are selected again`, 5000, "error")
    }
  }, [updateStatus, toast, moveFailureMessage, brandId, setPendingGroups])

  // Shows a move at once and sends it when the window closes. A newer move
  // replaces the toast, so whatever was still pending is sent right away: once
  // its Undo button is gone, the move is final.
  const scheduleMove = useCallback((moves: PendingMove[], message: string, opts?: { bulk?: boolean; stageTitle?: string }) => {
    for (const g of pendingRef.current) void commitGroup(g)
    const group: PendingGroup = {
      key: ++pendingKeySeq.current,
      moves,
      message,
      bulk: opts?.bulk ?? false,
      stageTitle: opts?.stageTitle ?? getStatusTitle(moves[0]?.newStatus ?? ""),
    }
    group.timer = setTimeout(() => { void commitGroup(group) }, UNDO_WINDOW_MS)
    setPendingGroups([...pendingRef.current, group])
    setUndoToast({ key: group.key, message })
  }, [commitGroup, setPendingGroups])

  const undoMove = useCallback((key: number) => {
    const group = pendingRef.current.find((g) => g.key === key)
    setUndoToast(null)
    if (!group) return
    if (group.timer) clearTimeout(group.timer)
    setPendingGroups(pendingRef.current.filter((g) => g.key !== key))
    if (group.bulk) setSelectedIds(new Set(group.moves.map((m) => m.id)))
    toast(group.moves.length === 1 ? `Undone — ${group.moves[0].name ?? "influencer"} is back where it was` : `Undone — ${group.moves.length} influencers are back where they were`, 2500)
  }, [setPendingGroups, toast])

  // Leaving the board or closing the tab never loses a move: whatever is still
  // in its window is sent immediately (keepalive lets it outlive the page).
  const commitGroupRef = useRef(commitGroup)
  useEffect(() => { commitGroupRef.current = commitGroup }, [commitGroup])
  useEffect(() => {
    const flushAll = () => { for (const g of pendingRef.current) void commitGroupRef.current(g, { keepalive: true }) }
    window.addEventListener("pagehide", flushAll)
    return () => {
      window.removeEventListener("pagehide", flushAll)
      flushAll()
    }
  }, [])

  // ── Collab type confirmed → deal agreed AND straight into Post Tracker ────
  // Confirming a Collaboration Type is the single action that both marks the
  // deal agreed and moves the influencer into Post Tracker with its default
  // initial status — no separate "Move to Post Tracker" click needed anymore.
  const handleCollabTypeConfirm = async (collabType: CollabType, deal: DealInput, addons: CollabAddons, usageRights: UsageRightsAnswer | undefined, usageRightsPeriod: UsageRightsPeriod | undefined, agreedRate?: number, commissionRate?: number) => {
    if (!pendingCollabId || !collabModalInfluencer) return
    const collabName = collabLabel({ type: collabType, ...addons })
    scheduleMove(
      [{ id: pendingCollabId, newStatus: "Deal Agreed", name: collabModalInfluencer.influencer,
         extra: { collaborationType: collabType, deal, addons, usageRights, usageRightsPeriod, agreedRate, commissionRate } }],
      `${collabModalInfluencer.influencer} moved to Post Tracker · ${collabName}`,
      { stageTitle: "Post Tracker" }
    )
    setCollabModalInfluencer(null)
    setPendingCollabId(null)
  }



  const handleCollabTypeCancel = () => {
    setCollabModalInfluencer(null)
    setPendingCollabId(null)
  }

  // ── Stage change from the profile sidebar's Stage dropdown ────────────────
  // Deliberately routed through the SAME handlers a column move uses, rather
  // than writing its own update: the dropdown previously had no handler wired
  // at all, so it changed only the sidebar's local state — the value snapped
  // back on reopen and nothing was ever persisted or moved on the board.
  //
  // Not Interested is the one case that cannot call handleStatusUpdate: that
  // opens the BOARD's reason modal, and the sidebar has already collected the
  // reason through its own. It goes straight to the same `updateStatus` the
  // board's own handleNiConfirm calls, with the reason the sidebar captured,
  // so both paths still write identically.
  //
  // Every other stage — forward or backward — goes through handleStatusUpdate,
  // which owns the permission check, the Deal Agreed collaboration-type modal,
  // the optimistic move and the toast.
  const handlePipelineStatusChangeFromSidebar = async (
    biId: string,
    newStatus: string,
    niReason?: string,
    declineNotes?: string
  ) => {
    if (newStatus === "Not Interested") {
      if (!canApprove) {
        toast("Only Owners and Managers can approve influencers", 2500, "error")
        return
      }
      const influencer = data.find((i) => i.id === biId)
      // The same transition rule handleStatusUpdate applies. This branch does
      // not go through it (the sidebar has already collected the reason, so it
      // must not re-open the board's modal), which means the check has to be
      // repeated here or declining would be the one move the panel could still
      // make from a stage that forbids it.
      if (influencer && !isTransitionAllowed(influencer.pipelineStatus, "Not Interested")) {
        toast(transitionRefusalReason(influencer.pipelineStatus, "Not Interested"), 3500, "error")
        return
      }
      scheduleMove(
        [{ id: biId, newStatus: "Not Interested", name: influencer?.influencer, extra: { niReason, declineNotes } }],
        `${influencer?.influencer ?? "Influencer"} moved to Not Interested${niReason ? ` · ${niReason}` : ""}`
      )
      return
    }

    await handleStatusUpdate(biId, newStatus)
  }

  const handleDragStart = (event: DragStartEvent) => setActiveId(event.active.id as string)

  const handleDragEnd = async (event: DragEndEvent, confirmed = false) => {
    const { active, over } = event
    setActiveId(null)
    if (!over) return

    const draggedId = active.id as string
    const destKey   = over.id as string
    const dragged   = data.find((item) => item.id === draggedId)
    if (!dragged) return

    if (!canApprove) {
      toast("Only Owners and Managers can approve influencers", 2500, "error")
      return
    }

    const newStatus = getStatusFromColumnKey(destKey)
    if (dragged.pipelineStatus === newStatus) return
    // An "In Post Tracker" card is drawn under Deal Agreed, so dropping it back
    // on that column is a drop onto its own column — nothing to move.
    if (dragged.pipelineStatus === "For Order Creation" && newStatus === "Deal Agreed") return

    if (!confirmed && isHardPass(dragged)) {
      setHardPassConfirm({ rows: [dragged], proceed: () => void handleDragEnd(event, true) })
      return
    }

    // Hand-over to Post Tracker — checked BEFORE the transition rule, which
    // would refuse it: "For Order Creation" is deliberately not a selectable
    // destination, because it must be reached by confirming a collaboration
    // type rather than picked directly. Same branch, same reason, same order
    // as handleStatusUpdate.
    // A move to Deal Agreed opens the collaboration-type modal and, once
    // confirmed, hands the row straight over to Post Tracker's For Order
    // Creation with the chosen type and deliverables.
    if (newStatus === "For Order Creation" || newStatus === "Deal Agreed") {
      setPendingCollabId(draggedId)
      setCollabModalInfluencer(dragged)
      return
    }

    // One check, the same rule the buttons and dropdowns use.
    //
    // A separate `isTerminal(source)` branch used to sit above this and emit
    // "Cannot move to <destination>" — which named the stage the user picked
    // when the actual cause was the stage the card came FROM. It is gone: this
    // check already covers a terminal source, and transitionRefusalReason
    // names the source, so the message says what is really wrong.
    if (!isTransitionAllowed(dragged.pipelineStatus, newStatus)) {
      toast(transitionRefusalReason(dragged.pipelineStatus, newStatus), 3500, "error")
      return
    }

    if (newStatus === "Not Interested") {
      setPendingNiId(draggedId)
      setNiModalInfluencer(dragged)
      return
    }

    const colTitle = columns.find((col) => col.key === destKey)?.title ?? getStatusTitle(newStatus)
    scheduleMove([{ id: draggedId, newStatus, name: dragged.influencer }], `${dragged.influencer} moved to ${colTitle}`)
  }

  const handleNiConfirm = async (reason: string, declineNotes?: string) => {
    if (!pendingNiId || !niModalInfluencer) return
    scheduleMove(
      [{ id: pendingNiId, newStatus: "Not Interested", name: niModalInfluencer.influencer, extra: { niReason: reason, declineNotes } }],
      `${niModalInfluencer.influencer} moved to Not Interested · ${reason}`
    )
    setNiModalInfluencer(null)
    setPendingNiId(null)
  }

  const handleNiCancel = () => { setNiModalInfluencer(null); setPendingNiId(null) }

  // ── Status update from card buttons / list dropdown ───────────────────────
  const handleStatusUpdate = useCallback(async (id: string, newStatus: string, confirmed = false): Promise<void> => {
    if (!canApprove) {
      toast("Only Owners and Managers can approve influencers", 2500, "error")
      return
    }
    const moving = data.find((i) => i.id === id)
    if (!confirmed && moving && newStatus !== moving.pipelineStatus && isHardPass(moving)) {
      setHardPassConfirm({ rows: [moving], proceed: () => void handleStatusUpdateRef.current(id, newStatus, true) })
      return
    }
    // ── Hand-over to Post Tracker ─────────────────────────────────────────
    // Checked BEFORE the transition rule below, because it is not a plain
    // stage move and that rule would refuse it: "For Order Creation" is
    // deliberately not a selectable destination (see SELECTABLE_STAGES), as
    // it must be reached by confirming a collaboration type rather than
    // picked directly. The modal supplies that type, and the PATCH it then
    // sends is the one the server accepts for this cascade.
    // Deal Agreed opens the same modal (see handleDragEnd). A row already in
    // Post Tracker is drawn under Deal Agreed, so there is nothing to do.
    if (newStatus === "For Order Creation" || newStatus === "Deal Agreed") {
      const handover = data.find((i) => i.id === id)
      if (handover?.pipelineStatus === "For Order Creation") return
      if (handover) {
        setPendingCollabId(id)
        setCollabModalInfluencer(handover)
      }
      return
    }

    // ── Transition check ──────────────────────────────────────────────────
    // Every movement control funnels through here — card quick-move buttons,
    // the list-view status dropdown and the Details panel's stage dropdown —
    // so this is the one client-side place the rule has to hold. It is the
    // same rule the server enforces (lib/pipeline-transitions.ts); this copy
    // exists to give an immediate, specific message instead of a round trip
    // ending in a 409, not to be the enforcement.
    const current = data.find((i) => i.id === id)
    if (current && !isTransitionAllowed(current.pipelineStatus, newStatus)) {
      toast(transitionRefusalReason(current.pipelineStatus, newStatus), 3500, "error")
      return
    }
    if (newStatus === "Not Interested") {
      const influencer = data.find((i) => i.id === id)
      if (influencer) { setPendingNiId(id); setNiModalInfluencer(influencer) }
      return
    }
    const influencer = data.find((i) => i.id === id)
    scheduleMove([{ id, newStatus, name: influencer?.influencer }], `${influencer?.influencer ?? "Influencer"} moved to ${getStatusTitle(newStatus)}`)
  }, [data, canApprove, toast, scheduleMove])
  const handleStatusUpdateRef = useRef(handleStatusUpdate)
  useEffect(() => { handleStatusUpdateRef.current = handleStatusUpdate }, [handleStatusUpdate])

  // ── Bulk selection helpers ────────────────────────────────────────────────
  const clearSelection = () => setSelectedIds(new Set())

  const toggleRowSelection = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  // ── Bulk stage move ───────────────────────────────────────────────────────
  // Reuses the exact same per-row `updateStatus` the single-row dropdown and
  // drag-and-drop use — no new endpoint, no duplicated status logic.
  //
  // Concurrency is capped rather than unbounded OR strictly serial:
  //
  //   * unbounded would put one request per selected row into a Prisma pool
  //     capped at connection_limit=3, which is what produced P2024 timeouts
  //     (see lib/dashboard-prefetch.ts for the measurements);
  //   * strictly serial was the previous behaviour, and its stated reason —
  //     that a failure rolls back a full-list snapshot — is no longer true.
  //     `updateStatus` restores only its own row now, so overlapping calls can
  //     no longer undo each other's successful writes.
  //
  // Two at a time leaves a connection free for whatever the user does next.
  const runBulkUpdate = async (
    newStatus: string,
    extra?: { niReason?: string; declineNotes?: string; collaborationType?: string; deal?: DealInput; addons?: CollabAddons; usageRights?: UsageRightsAnswer; usageRightsPeriod?: UsageRightsPeriod },
    confirmed = false
  ): Promise<void> => {
    const selected = data.filter((d) => selectedIds.has(d.id))

    // The hand-over into Post Tracker, which is sent as "Deal Agreed" plus a
    // collaboration type (the pair the PATCH route cascades to stage 5).
    //
    // It needs its own target rule. The plain rule below excludes a row whose
    // stage already EQUALS the destination, which is right for an ordinary
    // move but wrong here: a row sitting at Deal Agreed is precisely the one
    // this action is for, and it would have been filtered out of its own
    // hand-over. Rows already in Post Tracker are still excluded — that stage
    // is terminal and there is nothing left to hand over.
    const isHandover = newStatus === "Deal Agreed" && extra?.collaborationType !== undefined

    // Same rule the single-row paths apply, asked the same way: a row is a
    // target only if this exact move is permitted from where it currently is.
    // (`isTransitionAllowed` returns true for a no-op, so the second clause
    // still excludes rows already in the target stage.)
    const targets = selected.filter((d) =>
      isHandover
        ? d.pipelineStatus !== "For Order Creation"
        : isTransitionAllowed(d.pipelineStatus, newStatus) && d.pipelineStatus !== newStatus
    )
    const skipped = selected.length - targets.length
    // Named for where the rows actually land, so the toast does not report a
    // hand-over as a move to "Deal Agreed".
    const stageTitle = isHandover ? "Post Tracker" : getStatusTitle(newStatus)

    const hardPasses = targets.filter(isHardPass)
    if (!confirmed && hardPasses.length > 0) {
      setHardPassConfirm({ rows: hardPasses, proceed: () => void runBulkUpdate(newStatus, extra, true) })
      return
    }

    if (targets.length === 0) {
      toast(`Nothing to move — the selected influencers are already in ${stageTitle} or can't be moved`, 3500, "error")
      return
    }

    // Sent when the Undo window closes (commitGroup), with the same capped
    // concurrency and the same single invalidation as before.
    const skippedNote = skipped > 0 ? ` · ${skipped} skipped` : ""
    scheduleMove(
      targets.map((t) => ({ id: t.id, newStatus, name: t.influencer, extra })),
      `${targets.length} influencer${targets.length === 1 ? "" : "s"} moved to ${stageTitle}${skippedNote}`,
      { bulk: true, stageTitle }
    )
    clearSelection()
  }

  const handleBulkStageSelect = (newStatus: string) => {
    setShowBulkStageMenu(false)
    if (!canApprove) {
      toast("Only Owners and Managers can approve influencers", 2500, "error")
      return
    }
    if (selectedIds.size === 0) return
    // These two stages need extra input before they can be written; reuse the
    // existing modals, collecting one answer that applies to the whole batch.
    if (newStatus === "Not Interested")     { setBulkNiOpen(true); return }
    // Deal Agreed and the explicit hand-over both collect a collaboration type
    // (and deliverables) and move the selection into Post Tracker.
    if (newStatus === "For Order Creation" || newStatus === "Deal Agreed") { setBulkCollabOpen(true); return }
    void runBulkUpdate(newStatus)
  }

  const handleBulkNiConfirm = async (reason: string, declineNotes?: string) => {
    setBulkNiOpen(false)
    // One note applies to the whole selection, the same way one reason does.
    await runBulkUpdate("Not Interested", { niReason: reason, declineNotes })
  }

  const handleBulkCollabConfirm = async (collabType: CollabType, deal: DealInput, addons: CollabAddons, usageRights: UsageRightsAnswer | undefined, usageRightsPeriod: UsageRightsPeriod | undefined) => {
    setBulkCollabOpen(false)
    // Still sent as "Deal Agreed" + a collaboration type: that is the pair the
    // PATCH route turns into the cascade to stage 5 (see
    // pipelineStatusToFields). Only the menu entry that reaches this changed.
    await runBulkUpdate("Deal Agreed", { collaborationType: collabType, deal, addons, usageRights, usageRightsPeriod })
  }

  const openSidebar = useCallback((inf: PipelineInfluencer) => {
    setSelectedPartner(influencerToPartner(inf, brandId))
    setSidebarOpen(true)
  }, [brandId])

  // The partner actually rendered in the sidebar, rebuilt from the live row
  // whenever that row changes.
  //
  // `selectedPartner` is a snapshot taken when the panel opened, so it went
  // stale the moment anything moved the influencer — the Stage dropdown, a
  // drag behind the panel, a card button or a bulk move all update `data`
  // only. Re-deriving from `data` means the panel always shows the persisted
  // stage, which is also what lets the dropdown roll back when a move does
  // not commit (a cancelled Deal Agreed modal, or a failed write).
  //
  // Falls back to the snapshot if the row is gone from the current dataset
  // (e.g. filtered out mid-session), so the panel never blanks out.
  const sidebarPartner = useMemo(() => {
    if (!selectedPartner) return null
    const live = data.find((d) => d.id === selectedPartner.brandInfluencerId)
    return live ? influencerToPartner(live, brandId) : selectedPartner
  }, [selectedPartner, data, brandId])

  const handleColumnClick = (column: typeof columns[0]) => {
    setSelectedColumnStatus(column.status)
    setView("list")
    toast(`Showing "${column.title}"`, 2000)
  }

  const clearColumnFilter = () => {
    setSelectedColumnStatus(null)
    toast("Showing all influencers", 2000)
  }

  // ── Filtering ──────────────────────────────────────────────────────────────
  // Memoized so this filter/sort pipeline only recomputes when the inputs it
  // actually depends on change — not on every render (e.g. showFilterPanel
  // toggling, drag hover, tooltip hover).
  const filteredData = useMemo(() => {
    let result = data
      .filter((d) =>
        d.influencer.toLowerCase().includes(search.toLowerCase()) ||
        d.instagramHandle.toLowerCase().includes(search.toLowerCase())
      )
      // matchesColumnStatus, not a plain equality — the Deal Agreed column
      // covers "For Order Creation" rows too, and this list is what its header
      // opens. See matchesColumnStatus.
      .filter((d) => selectedColumnStatus ? matchesColumnStatus(d.pipelineStatus, selectedColumnStatus) : true)

    if (filters.locations.length > 0) result = result.filter((p) => filters.locations.includes(p.location ?? ""))
    if (filters.niches.length > 0)    result = result.filter((p) => filters.niches.includes(p.niche ?? ""))
    // Same widening as the column/list filter above: ticking "Deal Agreed" in
    // the filter panel has to find the same rows the Deal Agreed column shows.
    if (filters.stages.length > 0)    result = result.filter((p) => filters.stages.some((s) => matchesColumnStatus(p.pipelineStatus, s)))
    if (filters.platforms.length > 0) result = result.filter((p) => filters.platforms.includes(getPlatformLabel(p.platform)))
    result = [...result].sort((a, b) => {
      const da = new Date(a.createdAt ?? 0).getTime()
      const db = new Date(b.createdAt ?? 0).getTime()
      return sortOrder === "newest" ? db - da : da - db
    })
    return result
  }, [data, search, filters, selectedColumnStatus, sortOrder])

  // ── Bulk selection derived state ──────────────────────────────────────────
  // Derived, not stored: ids that no longer exist in the dataset (e.g. after a
  // refetch) are ignored rather than pruned in an effect, so the count can
  // never claim more than is actually selectable.
  const selectedInfluencers = useMemo(
    () => data.filter((d) => selectedIds.has(d.id)),
    [data, selectedIds]
  )
  const selectedCount        = selectedInfluencers.length
  const allVisibleSelected   = filteredData.length > 0 && filteredData.every((d) => selectedIds.has(d.id))
  const someVisibleSelected  = filteredData.some((d) => selectedIds.has(d.id))

  // Header checkbox shows a partial state when only some visible rows are selected
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someVisibleSelected && !allVisibleSelected
  }, [someVisibleSelected, allVisibleSelected])

  const toggleSelectAllVisible = () =>
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) filteredData.forEach((d) => next.delete(d.id))
      else filteredData.forEach((d) => next.add(d.id))
      return next
    })

  // Close the Move to Stage menu on outside click / Escape
  useEffect(() => {
    if (!showBulkStageMenu) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!bulkMenuRef.current?.contains(t) && !bulkBtnRef.current?.contains(t)) setShowBulkStageMenu(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setShowBulkStageMenu(false); bulkBtnRef.current?.focus() }
    }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [showBulkStageMenu])

  const activeFilterCount =
    filters.locations.length +
    filters.niches.length +
    filters.stages.length +
    filters.platforms.length +
    (selectedColumnStatus ? 1 : 0)
  // A plain search isn't a filter: it shows in the search box, not as
  // "Filters 1" (INS-008).

  const hasActiveFilters   = activeFilterCount > 0
  const searchTerm         = search.trim()
  const panelFilterCount   = activeFilterCount - (selectedColumnStatus ? 1 : 0)
  // Nothing matches the search/filters, but the brand does have creators: say
  // so plainly instead of leaving empty "Drop here" columns (INS-008).
  const noMatches          = data.length > 0 && filteredData.length === 0 && (searchTerm !== "" || activeFilterCount > 0)
  const clearSearchAndFilters = () => {
    setSearch("")
    setFilters(EMPTY_FILTERS)
    setSelectedColumnStatus(null)
  }
  const noMatchesMessage = (
    <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
      <IconSearch size={22} className="text-gray-300" />
      <p className="text-sm font-medium text-gray-700">
        {searchTerm
          ? <>No creators match &ldquo;{searchTerm}&rdquo;{panelFilterCount > 0 ? " with these filters" : ""}.</>
          : "No creators match these filters."}
      </p>
      <p className="text-xs text-gray-400">All {data.length} creators are still here. Check the spelling or clear the search.</p>
      <div className="flex items-center gap-2 mt-1">
        {searchTerm && (
          <button onClick={() => setSearch("")}
            className="px-3 h-8 rounded-lg bg-[#1FAE5B] text-white text-xs font-semibold hover:bg-[#0F6B3E] transition">
            Clear search
          </button>
        )}
        {activeFilterCount > 0 && (
          <button onClick={searchTerm ? clearSearchAndFilters : () => { setFilters(EMPTY_FILTERS); setSelectedColumnStatus(null) }}
            className="px-3 h-8 rounded-lg border border-[#0F6B3E]/20 text-xs font-semibold text-gray-700 hover:border-[#0F6B3E]/40 transition">
            {searchTerm ? "Clear search and filters" : "Clear filters"}
          </button>
        )}
      </div>
    </div>
  )
  const activeInfluencer   = activeId ? data.find((item) => item.id === activeId) : null
  const selectedColumnInfo = selectedColumnStatus ? columns.find((col) => col.status === selectedColumnStatus) : null

  // Display-only: a row keeps rendering under Deal Agreed while the persisted
  // stage (and Post Tracker) stay exactly as they are. One record, two views —
  // see matchesColumnStatus, which the list view and filter panel share so all
  // three agree on what Deal Agreed contains.
  const getItemsByColumn = (columnKey: string) => {
    const status = getStatusFromColumnKey(columnKey)
    return filteredData.filter((item) => matchesColumnStatus(item.pipelineStatus, status))
  }

  const renderCard = (inf: PipelineInfluencer) => (
    <PipelineCard
      influencer={inf}
      onOpenSidebar={openSidebar}
      onStatusChange={handleStatusUpdate}
      canApproveInfluencers={canApprove}
    />
  )

  const visibleColumns = columns.filter((c) => c.visible)

  if (isLoading) return <BoardSkeleton columns={visibleColumns.length || 4} label="Fetching data..." />

  // Only take over the page when there is genuinely nothing to show. A failed
  // BACKGROUND refresh on a board that already has cards used to replace the
  // whole board with this screen, discarding data that was still good — the
  // inline notice below reports that case and leaves the cards alone.
  // hasGivenUp, not error: a transient blip is still being retried silently,
  // and the skeleton above stays until it resolves or the budget is spent —
  // see the equivalent gate in the Post Tracker.
  if (hasGivenUp && data.length === 0) return (
    <div className="flex flex-col items-center justify-center gap-3 p-12">
      <IconAlertCircle size={32} className="text-gray-400" />
      <span className="text-sm text-gray-600">{error}</span>
      <button onClick={() => refetch()} className="px-4 py-2 bg-[#1FAE5B] text-white rounded-lg text-sm hover:bg-[#178a48] transition">Retry</button>
    </div>
  )

  return (
    <div className="flex flex-col gap-3 p-3 sm:p-4">
      {/* A refresh failed but the board still has its last good cards — say so
          inline instead of replacing the board (see the error gate above).
          hasGivenUp, not error: while the bounded retry is still running there
          is nothing for the user to do, so the board just stays as it is. */}
      {hasGivenUp && data.length > 0 && (
        <StaleDataNotice message={error ?? ""} onRetry={() => refetch()} />
      )}

      {/* Above the profile panel (z-500). */}
      <div className="relative z-[600]">
      <ConfirmationDialog
        isOpen={hardPassConfirm !== null}
        onClose={() => setHardPassConfirm(null)}
        onConfirm={() => { const p = hardPassConfirm?.proceed; setHardPassConfirm(null); p?.() }}
        variant="warning"
        title={hardPassConfirm?.rows.length === 1 ? "This creator was a Hard pass" : `${hardPassConfirm?.rows.length ?? 0} of these creators were a Hard pass`}
        message={hardPassConfirm?.rows.length === 1
          ? `${hardPassConfirm.rows[0].influencer} was declined as "${hardPassConfirm.rows[0].niReason}", which means don't contact again. Move them out of Not Interested anyway?`
          : "A Hard pass means don't contact again. Move them out of Not Interested anyway?"}
        confirmText="Move anyway"
      />
      </div>
      {niModalInfluencer && (
        <DeclineModal name={niModalInfluencer.influencer} handle={niModalInfluencer.instagramHandle} profileImageUrl={niModalInfluencer.profileImageUrl} onConfirm={handleNiConfirm} onCancel={handleNiCancel} />
      )}

      {/* Collab type modal — fires before Deal Agreed */}
      {collabModalInfluencer && (
        <CollabTypeModal
          influencer={collabModalInfluencer}
          onConfirm={handleCollabTypeConfirm}
          onCancel={handleCollabTypeCancel}
        />
      )}

      {/* Bulk variants of the same modals — one answer applied to the batch */}
      {bulkNiOpen && selectedCount > 0 && (
        <DeclineModal
          name={data.find((d) => selectedIds.has(d.id))?.influencer ?? ""}
          bulkCount={selectedCount}
          onConfirm={handleBulkNiConfirm}
          onCancel={() => setBulkNiOpen(false)}
        />
      )}
      {bulkCollabOpen && selectedCount > 0 && (
        <CollabTypeModal
          influencer={data.find((d) => selectedIds.has(d.id))!}
          bulkCount={selectedCount}
          onConfirm={handleBulkCollabConfirm}
          onCancel={() => setBulkCollabOpen(false)}
        />
      )}

      {/* The shared save pill in the bottom-right corner while a status write is
          actually in flight, out of the way of the board. The outcome message
          lands in the top dock below. */}
      <div className="notice-dock">
        <SaveStatusPill saving={isSaving} failed={saveFailed} message={saveMessage ?? undefined} />
      </div>

      {/* Outcome floating at the top right (`.notice-dock-top`,
          app/globals.css) — the answer the user was waiting for, where they
          are actually looking. h-9 is the toolbar Search field's height, so
          the two match without forcing the message to a fixed width. Slides
          in from the top to match the edge it now enters from; timing,
          wording and dismissal are untouched. */}
      <div className="notice-dock-top">
        {undoToast && (
          <div role="status" className="flex h-9 max-w-full items-center gap-3 rounded-lg pl-3 pr-1.5 shadow-lg text-white text-sm font-medium whitespace-nowrap animate-in slide-in-from-top-2 bg-gray-900">
            <span className="truncate">{undoToast.message}</span>
            <button
              type="button"
              onClick={() => undoMove(undoToast.key)}
              className="rounded-md px-2.5 py-1 text-sm font-semibold text-[#4ADE80] hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              Undo
            </button>
          </div>
        )}
        {showSuccessMessage && (
          <div className={`flex h-9 max-w-full items-center rounded-lg px-3 shadow-lg text-white text-sm font-medium whitespace-nowrap animate-in slide-in-from-top-2 ${toastType === "error" ? "bg-red-600" : "bg-[#1FAE5B]"}`}>
            <span className="truncate">{showSuccessMessage}</span>
          </div>
        )}
      </div>

      {sidebarOpen && sidebarPartner && (
        <InfluencerProfileSidebar
          partner={sidebarPartner}
          campaigns={[] as Campaign[]}
          allPartners={[]}
          onClose={() => setSidebarOpen(false)}
          onPipelineStatusChange={handlePipelineStatusChangeFromSidebar}
          onUsageRightsSaved={refetch}
        />
      )}

      {/* ── Single inline toolbar row ── */}
      <div className="flex items-center gap-2 flex-wrap">
        {/* Search */}
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <IconSearch size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search influencer..."
            data-tour="pipeline-search"
            className="w-full pl-9 pr-3 h-9 border border-[#0F6B3E]/20 rounded-lg outline-none focus:ring-2 focus:ring-[#1FAE5B] text-sm" />
        </div>

        {/* Filters */}
        <div className="relative">
          <button
            onClick={() => { if (!showFilterPanel) filterSnapshot.current = { filters, sortOrder }; setShowFilterPanel(!showFilterPanel) }}
            data-tour="pipeline-filters"
            className={`h-9 px-3 rounded-lg text-sm flex items-center gap-1.5 border transition-colors ${
              hasActiveFilters ? "bg-[#1FAE5B] text-white border-[#1FAE5B]" : "border-[#0F6B3E]/20 hover:border-[#0F6B3E]/40"
            }`}
          >
            <IconFilter size={15} />
            Filters
            {activeFilterCount > 0 && (
              <span className={`text-[10px] font-bold rounded-full w-4 h-4 flex items-center justify-center ${
                hasActiveFilters ? "bg-white/20 text-white" : "bg-[#1FAE5B] text-white"
              }`}>
                {activeFilterCount}
              </span>
            )}
          </button>

          {showFilterPanel && (
            <div className="absolute top-full left-0 mt-2 bg-white border border-gray-200 rounded-xl shadow-lg z-30 w-[420px] max-w-[90vw] max-h-[calc(100vh-240px)] overflow-y-auto p-4">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold text-gray-800 uppercase tracking-wide">Filter by</span>
                {hasActiveFilters && (
                  <button onClick={() => setFilters(EMPTY_FILTERS)}
                    className="text-xs text-gray-400 hover:text-red-500 transition flex items-center gap-1">
                    <IconX size={12} /> Clear all
                  </button>
                )}
              </div>
              {/* Section order, spacing and dividers mirror the Post Tracker
                  panel: chip groups first, then the two dropdowns in one row. */}
              <div className="flex flex-col gap-3">
                <TagSelect label="Pipeline Stage" options={STAGE_OPTIONS} selected={filters.stages}
                  onChange={(v) => setFilters((p) => ({ ...p, stages: v }))}
                  colorClass="bg-purple-50 text-purple-700 border-purple-200"
                  layout="grid" />
                <div className="border-t border-gray-100" />
                <TagSelect label="Platform" options={DEFAULT_PLATFORMS} selected={filters.platforms}
                  onChange={(v) => setFilters((p) => ({ ...p, platforms: v }))}
                  colorClass="bg-amber-50 text-amber-700 border-amber-200" />
                <div className="border-t border-gray-100" />
                <div className="grid grid-cols-2 gap-x-3 gap-y-3">
                  {/* Native selects, same as the Post Tracker panel. */}
                  <div className="flex flex-col gap-1"><label className="text-xs text-gray-500">Location</label><select value={filters.locations[0] ?? "all"} onChange={(e) => setFilters((p) => ({ ...p, locations: e.target.value === "all" ? [] : [e.target.value] }))} className="px-3 py-2 border border-gray-200 rounded-lg text-sm bg-gray-50 focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] appearance-none cursor-pointer"><option value="all">All Locations</option>{brandLocations.map((l) => <option key={l.id}>{l.name}</option>)}</select></div>
                  <div className="flex flex-col gap-1"><label className="text-xs text-gray-500">Niche</label><select value={filters.niches[0] ?? "all"} onChange={(e) => setFilters((p) => ({ ...p, niches: e.target.value === "all" ? [] : [e.target.value] }))} className="px-3 py-2 border border-gray-200 rounded-lg text-sm bg-gray-50 focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] appearance-none cursor-pointer"><option value="all">All Niches</option>{brandNiches.map((n) => <option key={n.id}>{n.name}</option>)}</select></div>
                </div>
              </div>
              {/* Sort inside filter panel */}
              <div className="mt-3 pt-3 border-t border-gray-100">
                <label className="text-xs text-gray-500 block mb-2">Sort by date</label>
                <div className="flex gap-2">
                  <button onClick={() => setSortOrder("newest")}
                    className={`flex-1 h-9 rounded-lg text-sm flex items-center justify-center gap-1.5 border font-medium transition-colors ${sortOrder === "newest" ? "bg-[#1FAE5B] text-white border-[#1FAE5B]" : "border-gray-200 text-gray-600 hover:border-gray-300"}`}>
                    <IconChevronDown size={14} /> Newest
                  </button>
                  <button onClick={() => setSortOrder("oldest")}
                    className={`flex-1 h-9 rounded-lg text-sm flex items-center justify-center gap-1.5 border font-medium transition-colors ${sortOrder === "oldest" ? "bg-[#1FAE5B] text-white border-[#1FAE5B]" : "border-gray-200 text-gray-600 hover:border-gray-300"}`}>
                    <IconChevronUp size={14} /> Oldest
                  </button>
                </div>
              </div>
              {(filters.locations.length > 0 || filters.niches.length > 0 || filters.stages.length > 0 || filters.platforms.length > 0) && (
                <div className="mt-3 pt-3 border-t border-gray-100 flex flex-wrap gap-1.5">
                  {filters.stages.map((s) => (
                    <span key={s} className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-50 text-purple-700 rounded-full text-[11px] font-medium">
                      {s}
                      <button onClick={() => setFilters((p) => ({ ...p, stages: p.stages.filter((x) => x !== s) }))} className="hover:text-purple-900 transition"><IconX size={10} /></button>
                    </span>
                  ))}
                  {filters.platforms.map((a) => (
                    <span key={a} className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-700 rounded-full text-[11px] font-medium">
                      {a}
                      <button onClick={() => setFilters((p) => ({ ...p, platforms: p.platforms.filter((x) => x !== a) }))} className="hover:text-amber-900 transition"><IconX size={10} /></button>
                    </span>
                  ))}
                  {filters.locations.map((l) => (
                    <span key={l} className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-50 text-blue-700 rounded-full text-[11px] font-medium">
                      {l}
                      <button onClick={() => setFilters((p) => ({ ...p, locations: p.locations.filter((x) => x !== l) }))} className="hover:text-blue-900 transition"><IconX size={10} /></button>
                    </span>
                  ))}
                  {filters.niches.map((n) => (
                    <span key={n} className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#1FAE5B]/10 text-[#0F6B3E] rounded-full text-[11px] font-medium">
                      {n}
                      <button onClick={() => setFilters((p) => ({ ...p, niches: p.niches.filter((x) => x !== n) }))} className="hover:text-[#0F6B3E]/70 transition"><IconX size={10} /></button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-end gap-2 mt-3 pt-3 border-t border-gray-100">
                <button onClick={cancelFilters}
                  className="px-5 py-1.5 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:border-gray-300 transition">
                  Cancel
                </button>
                <button onClick={() => setShowFilterPanel(false)}
                  className="px-5 py-1.5 bg-[#1FAE5B] text-white rounded-lg text-sm font-medium hover:bg-[#178a48] transition">
                  Apply
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Count — "N of M", as the Post Tracker toolbar reads, so a filtered
            view shows how much of the total is on screen. */}
        <span className="text-sm text-gray-500 whitespace-nowrap ml-1">
          {filteredData.length} of {data.length} influencer{data.length !== 1 ? "s" : ""}
        </span>

        {/* Real freshness, from the shared cache entry this board renders
            from — same component and placement on every board. */}
        <DataSyncStatus cacheKey={brandId ? `/api/brand/${brandId}/pipeline` : null} />

        {/* Spacer */}
        <div className="flex-1" />

        {/* View toggle */}
        <div className="inline-flex h-9 items-center rounded-lg border border-[#0F6B3E]/20 bg-white p-1" data-tour="pipeline-view-toggle">
          <button
            onClick={() => { setView("Board"); setSelectedColumnStatus(null) }}
            className={`h-7 px-3 rounded-md text-sm flex items-center gap-1.5 transition-all ${
              view === "Board"
                ? "bg-[#1FAE5B] text-white shadow-sm"
                : "text-gray-600 hover:bg-gray-50 hover:text-[#0F6B3E]"
            }`}
          >
            <IconLayoutKanban size={15} />
          </button>
          <button
            onClick={() => { setView("list"); setSelectedColumnStatus(null) }}
            className={`h-7 px-3 rounded-md text-sm flex items-center gap-1.5 transition-all ${
              view === "list"
                ? "bg-[#1FAE5B] text-white shadow-sm"
                : "text-gray-600 hover:bg-gray-50 hover:text-[#0F6B3E]"
            }`}
          >
            <IconList size={15} />
          </button>
        </div>
      </div>

      {/* ── KANBAN VIEW ── */}
      {view === "Board" && (
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
          <div ref={boardPanelRef} className="rounded-xl border border-[#0F6B3E]/10 bg-white px-3 pt-3 pb-3 overflow-x-auto" style={{ scrollSnapType: "x proximity" }}>
            {noMatches ? noMatchesMessage : (
            <div className="flex gap-3">

              {visibleColumns.filter((c) => c.key !== "not-interested").map((col, colIndex) => {
                const items = getItemsByColumn(col.key)
                return (
                  <DroppableColumn key={col.key} id={col.key} height={columnHeight}>
                    <div
                      className={`${col.color} text-white rounded-lg px-3 py-1.5 text-[13px] font-semibold flex items-center justify-between`}
                      data-tour={colIndex === 0 ? "pipeline-board" : undefined}
                    >
                      <span
                        onClick={() => handleColumnClick(col)}
                        className="flex-1 cursor-pointer hover:opacity-90 transition-opacity truncate mr-2"
                      >
                        {col.title}
                      </span>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <ColumnInfoTooltip status={col.status} variant="dark" />
                        <span className="bg-white/20 text-white rounded-full px-2 py-0.5 text-xs">{items.length}</span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 flex-1 min-h-0 overflow-y-auto mt-2 pr-1">
                      {items.map((inf) => (
                        <DraggableCard key={inf.id} id={inf.id} disabled={!canApprove}>
                          {renderCard(inf)}
                        </DraggableCard>
                      ))}
                      {items.length === 0 && (
                        <div className="border-2 border-dashed border-gray-200 rounded-lg p-3 text-center text-xs text-gray-400">Drop here</div>
                      )}
                    </div>
                  </DroppableColumn>
                )
              })}

              {/* Exit separator */}
              <div className="flex flex-col items-center justify-center px-2 flex-shrink-0">
                <div className="h-16 w-px bg-gray-200" />
                <span className="text-[9px] font-bold text-gray-400 uppercase tracking-widest py-2">exit</span>
                <div className="h-16 w-px bg-gray-200" />
              </div>

              {/* Not Interested column */}
              {(() => {
                const col   = columns.find((c) => c.key === "not-interested")!
                const items = getItemsByColumn(col.key)
                return (
                  <DroppableColumn id={col.key} height={columnHeight}>
                    <div className="bg-red-100 text-red-700 border border-red-200 rounded-lg px-3 py-1.5 text-[13px] font-semibold flex items-center justify-between">
                      <span
                        onClick={() => handleColumnClick(col)}
                        className="flex-1 cursor-pointer hover:opacity-90 transition-opacity truncate mr-2"
                      >
                        {col.title}
                      </span>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <ColumnInfoTooltip status={col.status} variant="light" />
                        <span className="bg-red-200 text-red-700 rounded-full px-2 py-0.5 text-xs">{items.length}</span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 flex-1 min-h-0 overflow-y-auto mt-2 pr-1">
                      {items.map((inf) => (
                        <DraggableCard key={inf.id} id={inf.id} disabled={!canApprove}>
                          {renderCard(inf)}
                        </DraggableCard>
                      ))}
                      {items.length === 0 && (
                        <div className="border-2 border-dashed border-red-200 rounded-lg p-3 text-center text-xs text-gray-400">Drop here</div>
                      )}
                    </div>
                  </DroppableColumn>
                )
              })()}
            </div>
            )}
          </div>

          <DragOverlay>
            {activeInfluencer ? (
              <div className="bg-white border border-gray-200 rounded-lg p-3 shadow-lg rotate-2 w-[min(78vw,200px)] sm:w-[200px]">
                {renderCard(activeInfluencer)}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      {/* ── BULK ACTION TOOLBAR — list view, only with a live selection ── */}
      {view === "list" && selectedCount > 0 && (
        <div className="flex items-center gap-2 px-3 py-2 bg-blue-50 border border-blue-200 rounded-lg flex-wrap">
          <span className="text-xs text-blue-700 font-medium">
            {selectedCount} selected
          </span>

          <div className="relative ml-auto sm:ml-0">
            <button
              ref={bulkBtnRef}
              onClick={() => setShowBulkStageMenu((v) => !v)}
              disabled={bulkBusy}
              aria-haspopup="menu"
              aria-expanded={showBulkStageMenu}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#1FAE5B] text-white rounded-lg hover:bg-[#178a48] transition disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] focus:ring-offset-1"
            >
              {bulkBusy ? (
                <>
                  <span className="w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                  Moving…
                </>
              ) : (
                <>
                  Move to Stage <IconChevronDown size={13} />
                </>
              )}
            </button>
            {showBulkStageMenu && !bulkBusy && (
              <div
                ref={bulkMenuRef}
                role="menu"
                aria-label="Move selected influencers to stage"
                className="absolute left-0 top-full mt-1 z-50 bg-white border border-gray-200 rounded-lg shadow-xl w-52 py-1"
              >
                {visibleColumns.map((col) => (
                  <button
                    key={col.key}
                    role="menuitem"
                    onClick={() => handleBulkStageSelect(col.status)}
                    className="flex items-center gap-2 w-full text-left px-3 py-2 text-xs text-gray-700 hover:bg-gray-50 focus:bg-gray-50 focus:outline-none transition"
                  >
                    <span className={`w-2 h-2 rounded-full ${col.color}`} />
                    {col.title}
                  </button>
                ))}
                {/* The hand-over, listed explicitly. "For Order Creation" is a
                    hidden column so it is not in visibleColumns, and bulk
                    "Deal Agreed" used to stand in for it — which is what sent
                    whole selections to a terminal stage unintentionally. */}
                <button
                  role="menuitem"
                  onClick={() => handleBulkStageSelect("For Order Creation")}
                  className="flex items-center gap-2 w-full text-left px-3 py-2 text-xs text-gray-700 hover:bg-gray-50 focus:bg-gray-50 focus:outline-none transition border-t border-gray-100 mt-1 pt-2"
                >
                  <span className="w-2 h-2 rounded-full bg-[#1FAE5B]" />
                  Move to Post Tracker
                </button>
              </div>
            )}
          </div>

          <button
            onClick={clearSelection}
            disabled={bulkBusy}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 rounded-lg hover:bg-blue-100 transition disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-blue-400 focus:ring-offset-1"
          >
            <IconX size={13} /> Clear Selection
          </button>
        </div>
      )}

      {/* ── LIST VIEW ── */}
      {view === "list" && (
        <div className="bg-white border rounded-xl overflow-hidden">
          {selectedColumnStatus && selectedColumnInfo && (
            <div className={`${selectedColumnInfo.color} px-4 py-3 text-white flex items-center justify-between`}>
              <div className="flex items-center gap-2">
                <IconLayoutList size={20} />
                <span className="font-semibold">{selectedColumnInfo.title}</span>
                <span className="text-sm bg-white/20 px-2 py-1 rounded">{filteredData.length} influencers</span>
              </div>
              <button onClick={clearColumnFilter} className="text-white hover:bg-white/20 px-2 py-1 rounded transition flex items-center gap-1">
                <IconX size={16} /> Clear filter
              </button>
            </div>
          )}
          <div style={{ overflowX: "auto" }}>
            <table className="w-full text-sm" style={{ borderCollapse: "collapse" }}>
              <thead className="bg-gray-50 border-b">
                <tr>
                  <th className="px-3 py-2 text-left font-medium text-gray-600 w-10">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      disabled={filteredData.length === 0}
                      aria-label={allVisibleSelected ? "Deselect all visible influencers" : "Select all visible influencers"}
                      className="w-4 h-4 rounded accent-[#1FAE5B] cursor-pointer disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] focus:ring-offset-1"
                    />
                  </th>
                  <th className="px-3 py-2 text-left font-medium text-gray-600">Influencer</th>
                  <th className="px-3 py-2 text-left font-medium text-gray-600">Platform</th>
                  <th className="px-3 py-2 text-left font-medium text-gray-600">Handle</th>
                  <th className="px-3 py-2 text-left font-medium text-gray-600">Location</th>
                  <th className="px-3 py-2 text-left font-medium text-gray-600">Followers</th>
                  <th className="px-3 py-2 text-left font-medium text-gray-600">Engagement</th>
                  <th className="px-3 py-2 text-left font-medium text-gray-600">Niche</th>
                  <th className="px-3 py-2 text-left font-medium text-gray-600">Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredData.length === 0 ? (
                  <tr><td colSpan={9} className="px-4 py-8 text-center text-gray-500">{noMatches ? noMatchesMessage : "No influencers found"}</td></tr>
                ) : (
                  filteredData.map((inf) => (
                    <tr
                      key={inf.id}
                      className={`border-t hover:bg-gray-50 cursor-pointer transition ${selectedIds.has(inf.id) ? "bg-blue-50/60" : ""}`}
                      onClick={() => openSidebar(inf)}
                    >
                      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedIds.has(inf.id)}
                          onChange={() => toggleRowSelection(inf.id)}
                          aria-label={`Select ${inf.influencer}`}
                          className="w-4 h-4 rounded accent-[#1FAE5B] cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] focus:ring-offset-1"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-3">
                          {inf.profileImageUrl ? (
                            <img src={inf.profileImageUrl} alt="" className="w-8 h-8 rounded-full object-cover flex-shrink-0" />
                          ) : (
                            <div className={`w-8 h-8 rounded-full flex-shrink-0 ${getAvatarColor(inf.influencer)} bg-opacity-20 flex items-center justify-center text-[#0F6B3E] font-semibold text-xs`}>
                              {inf.influencer.charAt(0)}
                            </div>
                          )}
                          <div>
                            <span className="font-medium">{inf.influencer}</span>
                            {inf.pipelineStatus === "Not Interested" && inf.niReason && (
                              <>
                              <p className="text-[11px] text-red-500 mt-0.5">{inf.niReason}</p>
                              {inf.declineNotes && (
                                <p className="text-[10px] text-gray-500 mt-0.5 leading-snug">{inf.declineNotes}</p>
                              )}
                              </>
                            )}
                            {inf.pipelineStatus === "For Order Creation" && (
                              <>
                                <p className="text-[11px] text-emerald-600 mt-0.5 flex items-center gap-1">
                                  <IconPackage size={10} /> In Post Tracker
                                </p>
                                {inf.collabType && (
                                  <p className="text-[10px] text-gray-400 mt-0.5">
                                    {inf.collab ? collabLabel(inf.collab) : COLLAB_TYPES.find((c) => c.id === inf.collabType)?.title}
                                  </p>
                                )}
                              </>
                            )}
                            {inf.pipelineStatus === "Deal Agreed" && inf.collabType && (
                              <p className="text-[10px] text-green-600 mt-0.5">
                                {inf.collab ? collabLabel(inf.collab) : COLLAB_TYPES.find((c) => c.id === inf.collabType)?.title}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="inline-flex min-w-0 items-center gap-1.5 leading-none">
                          <PlatformIcon platform={inf.platform} size={14} className="shrink-0" />
                          <span className="truncate">{getPlatformLabel(inf.platform) || "—"}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[#0F6B3E] font-medium">{inf.instagramHandle}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1"><IconLocation size={14} className="text-gray-400" />{inf.location || "—"}</div>
                      </td>
                      <td className="px-3 py-2">{inf.followerCount?.toLocaleString() || inf.followers}</td>
                      <td className="px-3 py-2">{inf.engagementRate}</td>
                      <td className="px-3 py-2">
                        {inf.niche ? (
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              setFilters((p) => ({
                                ...p,
                                niches: p.niches.includes(inf.niche!)
                                  ? p.niches.filter((n) => n !== inf.niche)
                                  : [...p.niches, inf.niche!],
                              }))
                            }}
                            className={`px-2 py-1 rounded text-xs font-medium transition-colors ${
                              filters.niches.includes(inf.niche)
                                ? "bg-[#1FAE5B]/15 text-[#0F6B3E] ring-1 ring-[#1FAE5B]/40"
                                : "bg-gray-100 text-gray-700 hover:bg-[#1FAE5B]/10 hover:text-[#0F6B3E]"
                            }`}
                          >
                            {inf.niche}
                          </button>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <div className="flex items-center" onClick={(e) => e.stopPropagation()}>
                          <StatusDropdown currentStatus={inf.pipelineStatus} onStatusChange={(s) => handleStatusUpdate(inf.id, s)} canApproveInfluencers={canApprove} />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}