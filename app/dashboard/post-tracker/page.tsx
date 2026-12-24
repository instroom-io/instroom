// app/dashboard/post-tracker/page.tsx
// UI consistent with pipeline kanban:
// - Same column header style (colored bg, title, count badge, ⓘ info tooltip)
// - Description text removed from below header — moved into tooltip
// - Same card style (name, handle, platform, location, followers, eng)
// - Stage action buttons on cards (→ Next Stage arrows)
// - Profile drawer shows current stage with ability to change it

"use client"

import { ConfirmationDialog } from "@/components/table-sheet/modals"
import { ContentReceivedPanel } from "@/components/content-upload/content-received-panel"
import {
  collabLabel, removeRightsMessage, REMOVE_RIGHTS_TITLE, usageRightsLabel, usageRightsLocked, usageRightsPeriodLabel, usageRightsStart, usageRightsTimeline,
  usageRightsTimelineText, USAGE_RIGHTS_LINE, USAGE_RIGHTS_NO_TIP, USAGE_RIGHTS_PERIODS, USAGE_RIGHTS_YES_TIP,
  type UsageRightsTimeline,
  isUgcContentOnly,
} from "@/lib/collab-types"
import { useState, useCallback, useMemo, useRef, Suspense, useEffect, memo, type CSSProperties } from "react"
import { useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import {
  DndContext, DragOverlay, closestCorners, PointerSensor,
  useSensor, useSensors, type DragStartEvent, type DragEndEvent,
} from "@dnd-kit/core"
import { useDroppable } from "@dnd-kit/core"
import { useDraggable } from "@dnd-kit/core"
import {
  IconSearch, IconX, IconChevronDown, IconChevronUp,
  IconLayoutKanban, IconList, IconFilter, IconLocation,
  IconLayoutList, IconLink, IconArrowRight, IconAlertTriangle, IconCircleCheck,
} from "@tabler/icons-react"
import { completionBlockedMessage, postsProgress } from "@/lib/post-tracker/completion"
import {
  DEAL_PLATFORMS, MAX_PER_FORMAT, bonusPostLabel, isBonusPost, dealPlatformFor, dealProgress, dealTotal, deliverablesForDeal, formatProgressLine, isUgcDeal,
  type DealInput,
  platformStatuses, platformStatusLine, type PlatformStatus,
} from "@/lib/deal-posts"
import { DealPostsEditor, dealBlockReason } from "@/components/pipeline/deal-posts-editor"
import { createPortal } from "react-dom"
import { LATE_TOOLTIP, LOST_TOOLTIP, NO_POST_AFTER_DAYS, noPostDays, type NoPostState } from "@/lib/post-tracker/no-post"
import { CurrencyPicker, useWorkspaceCurrency } from "@/components/currency/currency-picker"
import { formatMoney, isCurrencyCode } from "@/lib/currencies"
import { affiliateSetupSummary, missingAttribution, primaryMethod, setupFromMethod, type AffiliateSetup, type CommissionType } from "@/lib/affiliate-setup"
import { AffiliateSetupEditor, CommissionInput, parseCommission, setupForPlatforms } from "@/components/collab/affiliate-setup-editor"
import { useClosedData, type ClosedInfluencer, type ClosedColumn, type OrderDetailsFields, type PostDetailsFields, type UpdateColumnResult, type PaidCollabData, type PostMetricsResult, type UsageRightsPatch, type AddAffiliateInput } from "@/hooks/useClosedData"
import { ADS_ONLY_NOTE, ADS_ONLY_TIP, TRYBE_NOTE, adCodeState, adsNeedCode, adsSummary, type AdCode } from "@/lib/ads-setup"
import { AdCodesPanel } from "@/components/collab/ad-codes-panel"
import { parseMetricInput } from "@/lib/post-tracker-status"
import {
  getDeliverables, deliverablePostUrl, blankDeliverable,
  effectiveUsageRights, isUgcOnly, isNoPostRequired, withoutPostUsageRights, type CampaignDeliverable,
} from "@/lib/deliverables"
import { invalidateInfluencerDerivedCaches, closedCacheKey } from "@/lib/cache-invalidation"
import { DataSyncStatus } from "@/components/data-sync-status"
import { ProfilePicture, PlatformIcon } from "@/components/table-sheet/ui-atoms"
import { getPlatformLabel } from "@/components/table-sheet/utils"
import { formatDealRate, orderProductsOf, productCostOf, type OrderProduct } from "@/lib/pipeline-transitions"
import {
  DrawerShell, DrawerHeader, DrawerControl, DrawerTabs, DrawerBody, DrawerActionBar,
} from "@/components/shared/influencer-drawer"
import { DEFAULT_PLATFORMS } from "@/components/table-sheet/constants"
import { SaveStatusPill } from "@/components/save-status-pill"
import { StaleDataNotice } from "@/components/stale-data-notice"
import { useBrandCapabilities } from "@/hooks/useBrandCapabilities"
import { SubscriptionGate } from "@/components/ui/subscription-gate"
import { HistoryTab, LastEditedBy } from "@/components/InfluencerProfileSidebar"
import { AttributionTab, prefetchAttribution } from "@/components/shared/attribution-tab"
import { InfluencerStatsTab, prefetchStats } from "@/components/shared/influencer-stats-tab"
import { prefetchHistory } from "@/lib/activity-history"
import { PaidCollabTab, type PaidCollabPayment } from "@/components/table-sheet/profile-sidebar"
import { BoardSkeleton } from "@/components/shared/skeletons"
import { StageDropdown, type StageOption } from "@/components/shared/stage-dropdown"
import { StageActionButton } from "@/components/shared/stage-action-button"
import { InfoTooltip } from "@/components/shared/anchored-tooltip"
import AutoPostDetectionCard, { DetectionNothingToWatchBanner } from "./AutoPostDetection"
import { CAMPAIGN_TYPES, CampaignBadge } from "./campaign-types"
import { readDroppedPostUrl, type DetectedPost } from "./DetectedPostsList"
import { fetchCached } from "@/lib/data-cache"
import { useSubscriptionGate } from "@/hooks/useSubscriptionGate"
import { EmailModal } from "@/components/shared/email-modal"
import { useBrandTaxonomy } from "@/hooks/useBrandTaxonomy"
import { fmtAvg, avgsMissing, AVG_MISSING_NOTE } from "@/lib/avg-metrics"
import { useMissingAverages } from "@/hooks/useMissingAverages"

// ─── Constants ────────────────────────────────────────────────────────────────

const COLUMNS: { key: ClosedColumn; title: string; color: string; description: string; move?: string }[] = [
  {
    key:   "For Order Creation",
    title: "For Order Creation",
    color: "bg-[#1FAE5B]",
    description: "Order has not been placed yet. The influencer's deal is agreed and shipping address is confirmed — ready for fulfilment.",
    move: "Move to In-Transit once the order has been shipped.",
  },
  {
    key:   "In-Transit",
    title: "In-Transit",
    color: "bg-yellow-500",
    description: "Order shipped and tracking number obtained. Waiting for the product to arrive at the influencer's address.",
    move: "Move to Delivered once the influencer confirms receipt.",
  },
  {
    key:   "Delivered",
    title: "Delivered",
    color: "bg-cyan-500",
    description: "Product delivered. The influencer has the product and content creation is underway. After 10 days with no post, the card moves to No post, except UGC without Affiliate, which moves on when its content is received.",
    move: "Move to Posted once the content goes live.",
  },
  {
    key:      "Posted",
    title:    "Posted / Content received",
    color:    "bg-[#0F6B3E]",
    description: "Content is live, or UGC content received. Moves here when a post is detected, when you add the post link, or for UGC when the content (Drive link) is in. Posting is optional for UGC: a later post still counts as a bonus.",
  },
  {
    key:      "No post",
    title:    "No post",
    color:    "bg-red-400",
    description: "No post yet, 10+ days after delivery. Still tracked: if the creator posts, the card moves to Posted. After 90 days with no post, it's marked Lost.",
  },
  {
    key:   "Issues",
    title: "Issues",
    color: "bg-purple-500",
    description: "Something has gone wrong with this campaign — a failed or returned delivery, a wrong address, a damaged item, or another blocker. The influencer is still in the campaign; resolve the issue and move them back into the flow.",
    move: "Move back to the stage the campaign should resume from once the issue is resolved.",
  },
]

// Badge colours for the stage dropdown — the soft 100/800 shades the Pipeline
// board's status badges use (getStatusColor in kanban-board.tsx), so both
// surfaces read as one system. "Posted" is the darker green end state.
const STAGE_BADGE_CLASS: Record<ClosedColumn, string> = {
  "For Order Creation": "bg-green-100 text-green-800 border-green-300",
  "In-Transit":         "bg-amber-100 text-amber-800 border-amber-300",
  "Delivered":          "bg-cyan-100 text-cyan-800 border-cyan-300",
  "Posted":             "bg-emerald-100 text-emerald-900 border-emerald-400",
  "No post":            "bg-red-100 text-red-800 border-red-300",
  "Issues":             "bg-purple-100 text-purple-800 border-purple-300",
}

/** Completed is stored as Posted + completed. */
type StageView = ClosedColumn | "Completed"
const stageView = (inf: Pick<ClosedInfluencer, "closedStatus" | "completed">): StageView =>
  inf.closedStatus === "Posted" && inf.completed ? "Completed" : inf.closedStatus
const withCompleted = <T,>(list: T[], keyOf: (t: T) => string, completed: T): T[] =>
  list.flatMap((t) => (keyOf(t) === "Posted" ? [t, completed] : [t]))

// Options for the shared badge dropdown (same component the Pipeline uses)
const STAGE_DROPDOWN_OPTIONS: StageOption[] = withCompleted(
  COLUMNS.map((c) => ({ value: c.key as string, label: c.title, dotColor: c.color, badgeClass: STAGE_BADGE_CLASS[c.key] })),
  (o) => o.value,
  { value: "Completed", label: "Completed", dotColor: "bg-[#1FAE5B]", badgeClass: "bg-green-100 text-green-800 border-green-300" },
)

// ─── Filter state ─────────────────────────────────────────────────────────────
// No name/handle fields — the global search bar is the only search input.
interface PostTrackerFilters {
  location: string
  niche:    string
  stages:   StageFilter[]
  types:    string[]
  platforms: string[]
}

const EMPTY_FILTERS: PostTrackerFilters = { location: "all", niche: "all", stages: [], types: [], platforms: [] }

// No post is two filters, Late and Lost (INS-015), the same words the cards use.
type StageFilter = StageView | NoPostState
const STAGE_FILTER_OPTIONS = withCompleted(
  COLUMNS.flatMap((c) => c.key === "No post"
    ? [{ value: "Late", label: "No post · Late" }, { value: "Lost", label: "No post · Lost" }]
    : [{ value: c.key as string, label: c.title }]),
  (o) => o.value,
  { value: "Completed", label: "Completed" },
)
const stageFilterOf = (inf: ClosedInfluencer): StageFilter =>
  inf.closedStatus === "No post" ? (inf.noPostLostAt ? "Lost" : "Late") : stageView(inf)

// Stage order, used to gate quick actions on cards. Purely a UI concern — the
// stage dropdown and drag-and-drop still allow every transition.
const STAGE_RANK: Record<ClosedColumn, number> = {
  "For Order Creation": 0,
  "In-Transit":         1,
  "Delivered":          2,
  "Posted":             3,
  "No post":            4,
  // Off the linear fulfilment scale — "Issues" is a side state, not a step
  // further along it. Ranked above the exits so canQuickMarkNoPost stays true
  // for a row parked here (a stalled delivery can still end as a no-post).
  "Issues":             5,
}

// "No post" is only a meaningful outcome once the product has actually landed,
// so the quick action stays hidden until Delivered. Before that a stray click
// would drop an influencer straight out of the workflow.
const canQuickMarkNoPost = (stage: ClosedColumn) => STAGE_RANK[stage] >= STAGE_RANK["Delivered"]

// ─── "Posted" requires evidence of a published post ───────────────────────────
// A manual move to Posted needs proof that a post exists. There are two forms
// of proof, and either is sufficient:
//
//   1. A Post URL entered by hand on the Post tab.
//   2. A post found by Automatic Post Detection — a real DetectedPost row,
//      counted per influencer by the closed list route.
//
// Requiring (1) even when (2) exists was blocking a legitimately posted
// influencer: detection had already confirmed the post, but the stage move was
// refused because nobody had re-typed the link the system already had.
//
// Note this keys on detection RESULTS, not on the detection toggle. Having
// Automatic Post Detection switched on is not itself evidence — with the
// feature enabled but nothing found yet, the Post URL requirement still holds.
const hasPostUrl = (inf: Pick<ClosedInfluencer, "postUrl">) => Boolean(inf.postUrl?.trim())
const hasDetectedPost = (inf: Pick<ClosedInfluencer, "detectedPostCount">) =>
  (inf.detectedPostCount ?? 0) > 0
const hasPostEvidence = (inf: Pick<ClosedInfluencer, "postUrl" | "detectedPostCount">) =>
  hasPostUrl(inf) || hasDetectedPost(inf)
// Posted always needs at least one post. For a row with campaign deliverables,
// a link on any deliverable counts too — it then sits in Posted at
// "1/N deliverables" until the rest are linked. Same rule as the closed PATCH
// route.
const canEnterPosted = (inf: Pick<ClosedInfluencer, "postUrl" | "detectedPostCount" | "paidCollabData" | "campaignType" | "driveLink">) =>
  hasPostEvidence(inf) || getDeliverables(inf.paidCollabData).some(d => Boolean((d.postUrl ?? "").trim())) || hasUgcContent(inf)
const hasUgcContent = (inf: Pick<ClosedInfluencer, "paidCollabData" | "campaignType" | "driveLink">) =>
  isUgcOnly(inf.campaignType) &&
  (Boolean(inf.driveLink?.trim()) || getDeliverables(inf.paidCollabData).some(d => Boolean((d.driveLink ?? "").trim())))

/**
 * Stages where the post FIELDS make sense.
 *
 * Delivered is the earliest: the product has arrived, so the influencer CAN
 * post — not that they have. Before that (For Order Creation, In-Transit) there
 * is nothing to describe, and an empty Post URL / Posted At / Likes form on an
 * order that has not arrived invites recording a post that cannot exist.
 *
 * "No post" keeps the fields: it is the record of a decision made after
 * delivery, and a URL can still be pasted if the influencer posts late.
 */
const POST_FIELD_STAGES: ClosedColumn[] = ["Delivered", "Posted", "No post"]

/**
 * Should the post fields be offered for this influencer?
 *
 * The stage gate above covers a row that has never held post data. It is NOT
 * the whole rule, because a stage move can go backwards: an influencer marked
 * Delivered by mistake (or moved back for any other reason) keeps whatever
 * Post URL was already saved — mapClosedToPipelineFields clears
 * content_posted/posted_at on the way back but deliberately does not delete
 * the URL itself, since that is real data the user entered.
 *
 * Hiding the fields on such a row stranded that data: it stayed in the
 * database, still counted as evidence of a post, and there was no way to see,
 * correct or clear it until the row happened to reach Delivered again. So a
 * row that ALREADY has post data keeps its fields at any stage — the fields
 * are shown to fix what is there, not to invent a post that cannot exist yet,
 * which is what the stage gate is guarding against.
 */
const canTrackPost = (
  inf: Pick<ClosedInfluencer, "closedStatus" | "postUrl" | "detectedPostCount">
) => POST_FIELD_STAGES.includes(inf.closedStatus) || hasPostEvidence(inf)

/**
 * Stages where Automatic Post Detection runs.
 *
 * Deliberately identical to the server's gate in lib/post-tracker/monitor.ts,
 * which keeps stage >= 6 (In-Transit = 6, Delivered = 7, Posted = 8,
 * Issues = 9). Tracking starts when the order ships, and only posts published
 * after the In-Transit date are picked up. "No post" isn't listed: it keeps
 * its order stage (INS-015), so it's offered separately when stage >= 6. Older
 * manual No post cards were set to stage 0 and the pass skips them.
 */
const POST_DETECTION_STAGES: ClosedColumn[] = ["In-Transit", "Delivered", "Posted", "Issues"]

/** Should Automatic Post Detection be offered for this influencer? */
const canDetectPost = (status: ClosedColumn) => POST_DETECTION_STAGES.includes(status)

// Forward flow
const NEXT_STAGE: Record<ClosedColumn, ClosedColumn | null> = {
  "For Order Creation": "In-Transit",
  "In-Transit":         "Delivered",
  "Delivered":          "Posted",
  "Posted":             null,
  "No post":            null,
  // No single forward step: a resolved issue resumes at whichever stage the
  // campaign had actually reached, which only the user knows. The card shows
  // no quick-advance button here — the dropdown and drag are the way out.
  "Issues":             null,
}

// Collaboration types with a paid component — only these show the
// "Paid collab details" tab. Gifting / Affiliate / UGC / TikTok Shop don't.

// ─── Helpers ──────────────────────────────────────────────────────────────────
function getAvatarColor(name: string) {
  const colors = ["bg-pink-500","bg-purple-500","bg-indigo-500","bg-blue-500","bg-cyan-500","bg-teal-500","bg-green-500","bg-yellow-500","bg-orange-500","bg-red-500","bg-rose-500"]
  return colors[name.charCodeAt(0) % colors.length]
}
// ─── Missing Post URL warning ─────────────────────────────────────────────────
// ─── Posted is terminal ──────────────────────────────────────────────────────
// Shown when the server refuses a move away from Posted (HTTP 409). Confirming
// re-issues the same move with resetWorkflow, which the API only honours for
// brand owners and managers.
// Completed before every required post is in (INS-037): blocked, with the
// count. Owners and managers may still complete it with a reason, e.g. the
// brand accepted 2 of 3; History records the reason.
function CompleteEarlyDialog({ influencerName, message, onConfirm, onCancel }: {
  influencerName: string
  message: string
  onConfirm: (reason: string) => void
  onCancel: () => void
}) {
  const [reason, setReason] = useState("")
  return (
    <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/50 p-4" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="complete-early-title"
        className="bg-white rounded-2xl shadow-2xl w-[440px] max-w-full overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 px-6 pt-6 pb-4">
          <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0">
            <IconAlertTriangle size={20} className="text-amber-600"/>
          </div>
          <div className="flex-1">
            <h2 id="complete-early-title" className="text-base font-semibold text-gray-900">Not all posts delivered yet</h2>
            <p className="text-sm text-gray-600 mt-2 leading-relaxed">
              <span className="font-medium text-gray-900">{influencerName}</span>: {message}
            </p>
            <p className="text-sm text-gray-600 mt-3 leading-relaxed">
              If the brand accepted fewer posts, you can complete it now. Say why; it&apos;s saved in History.
            </p>
            <textarea
              autoFocus
              value={reason}
              onChange={e => setReason(e.target.value)}
              maxLength={300}
              rows={2}
              placeholder="e.g. Brand accepted 2 of 3 posts"
              className="mt-2 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#1FAE5B]"
            />
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-6 py-4 bg-gray-50 border-t border-gray-100">
          <button
            onClick={onCancel}
            className="px-4 py-1.5 text-sm font-medium text-gray-600 rounded-lg border border-gray-200 hover:bg-gray-100 transition focus:outline-none focus:ring-2 focus:ring-gray-400 focus:ring-offset-1"
          >
            Keep in Posted
          </button>
          <button
            disabled={!reason.trim()}
            onClick={() => onConfirm(reason.trim())}
            className="px-4 py-1.5 text-sm font-medium bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-amber-600 focus:ring-offset-1"
          >
            Complete anyway
          </button>
        </div>
      </div>
    </div>
  )
}

function ResetWorkflowDialog({ influencerName, target, onConfirm, onCancel }: {
  influencerName: string
  target: ClosedColumn
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/50 p-4" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="reset-workflow-title"
        className="bg-white rounded-2xl shadow-2xl w-[440px] max-w-full overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 px-6 pt-6 pb-4">
          <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0">
            <IconAlertTriangle size={20} className="text-amber-600"/>
          </div>
          <div className="flex-1">
            <h2 id="reset-workflow-title" className="text-base font-semibold text-gray-900">Reset Workflow?</h2>
            <p className="text-sm text-gray-600 mt-2 leading-relaxed">
              <span className="font-medium text-gray-900">{influencerName}</span> has already reached{" "}
              <span className="font-medium text-gray-900">Posted</span>, which is the final stage of the Post Tracker
              workflow.
            </p>
            <p className="text-sm text-gray-600 mt-2 leading-relaxed">
              Moving back to <span className="font-medium text-gray-900">{target}</span> resets the workflow and clears
              the posted state. Only owners and managers can do this.
            </p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-6 py-4 bg-gray-50 border-t border-gray-100">
          <button
            onClick={onCancel}
            className="px-4 py-1.5 text-sm font-medium text-gray-600 rounded-lg border border-gray-200 hover:bg-gray-100 transition focus:outline-none focus:ring-2 focus:ring-gray-400 focus:ring-offset-1"
          >
            Cancel
          </button>
          <button
            autoFocus
            onClick={onConfirm}
            className="px-4 py-1.5 text-sm font-medium bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition focus:outline-none focus:ring-2 focus:ring-amber-600 focus:ring-offset-1"
          >
            Reset Workflow
          </button>
        </div>
      </div>
    </div>
  )
}

function PostUrlRequiredDialog({ onGoToPostDetails, onCancel }: {
  onGoToPostDetails: (() => void) | null
  onCancel: () => void
}) {
  return (
    <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/50 p-4" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="post-url-required-title"
        className="bg-white rounded-2xl shadow-2xl w-[440px] max-w-full overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 px-6 pt-6 pb-4">
          <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0">
            <IconAlertTriangle size={20} className="text-amber-600"/>
          </div>
          <div className="flex-1">
            <h2 id="post-url-required-title" className="text-base font-semibold text-gray-900">Cannot Move to Posted</h2>
            <p className="text-sm text-gray-600 mt-2 leading-relaxed">
              A post link or detected post is required.
            </p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-6 py-4 bg-gray-50 border-t border-gray-100">
          <button
            onClick={onCancel}
            className="px-4 py-1.5 text-sm font-medium text-gray-600 rounded-lg border border-gray-200 hover:bg-gray-100 transition focus:outline-none focus:ring-2 focus:ring-gray-400 focus:ring-offset-1"
          >
            Cancel
          </button>
          {onGoToPostDetails && (
            <button
              autoFocus
              onClick={onGoToPostDetails}
              className="px-4 py-1.5 text-sm font-medium bg-[#1FAE5B] text-white rounded-lg hover:bg-[#178a48] transition focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] focus:ring-offset-1"
            >
              Go to Post Details
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Issue Note Modal ─────────────────────────────────────────────────────────
// Fires before any move INTO Issues — same layout as the Pipeline's Deal Agreed
// (collaboration type) modal. The note is required, and is appended to the
// influencer's profile notes (BrandInfluencer.notes) in the same PATCH as the
// move, so the Notes field shows it straight away without a refresh.
function IssueNoteModal({ targets, onConfirm, onCancel }: {
  targets: ClosedInfluencer[]
  onConfirm: (note: string) => void
  onCancel: () => void
}) {
  const [note, setNote] = useState("")
  const trimmed = note.trim()
  const single = targets.length === 1 ? targets[0] : null

  return (
    <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/50 p-3 sm:p-4" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="issue-note-title"
        className="bg-white rounded-2xl shadow-2xl w-[560px] max-w-[calc(100vw-2rem)] max-h-[90vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between px-4 sm:px-6 pt-5 sm:pt-6 pb-4 border-b border-gray-100">
          <div>
            <h2 id="issue-note-title" className="text-base font-semibold text-gray-900">Move to Issues</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              {single
                ? "Describe the issue with this post before moving it to Issues."
                : `Describe the issue to apply to all ${targets.length} selected influencers before moving them to Issues.`}
            </p>
          </div>
          <button onClick={onCancel} aria-label="Close" className="text-gray-400 hover:text-gray-600 transition ml-4 mt-0.5">
            <IconX size={18} />
          </button>
        </div>

        {/* Influencer Info */}
        <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-2">
          <div className="flex flex-wrap items-center gap-3 bg-gray-50 rounded-xl px-3 sm:px-4 py-3 border border-gray-100">
            {single ? (
              <>
                <ProfilePicture src={single.profileImageUrl ?? undefined} name={single.influencer} handle={single.handle} size={40} />
                <div>
                  <p className="text-sm font-semibold text-gray-900">{single.influencer}</p>
                  <p className="text-xs text-gray-500">@{single.handle}</p>
                </div>
              </>
            ) : (
              <>
                <div className="w-10 h-10 rounded-full bg-purple-100 flex items-center justify-center text-purple-600 font-semibold text-sm">{targets.length}</div>
                <div>
                  <p className="text-sm font-semibold text-gray-900">{targets.length} influencers selected</p>
                  <p className="text-xs text-gray-500">The note below is added to each of their profiles</p>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Note */}
        <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-4">
          <label htmlFor="issue-note" className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">
            Issue notes <span className="text-red-500">*</span>
          </label>
          <textarea
            id="issue-note"
            autoFocus
            required
            rows={4}
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="e.g. Wrong product shown, missing brand tag, post taken down…"
            className="w-full text-sm text-gray-700 px-3 py-2 bg-white border border-gray-200 rounded-lg resize-y focus:outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20"
          />
          <p className="text-[11px] text-gray-400 mt-2">
            Required. Saved to the influencer&apos;s profile notes.
          </p>
        </div>

        {/* Footer */}
        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 px-4 sm:px-6 py-3 sm:py-4 border-t border-gray-100 bg-gray-50/50 rounded-b-2xl">
          <p className="text-[11px] text-gray-400">
            This flags the post and moves it to Issues
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              onClick={onCancel}
              className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700 rounded-lg border border-gray-200 hover:bg-gray-50 transition bg-white"
            >
              Cancel
            </button>
            <button
              onClick={() => trimmed && onConfirm(trimmed)}
              disabled={!trimmed}
              className="px-4 sm:px-6 py-2 text-sm font-medium text-white bg-purple-600 rounded-lg hover:bg-purple-700 transition disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 whitespace-nowrap"
            >
              <IconAlertTriangle size={14} />
              Move to Issues
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Appends a dated issue entry to the existing profile notes. */
function appendIssueNote(existing: string | undefined, note: string) {
  const entry = `[Issue · ${new Date().toLocaleDateString()}] ${note}`
  return existing?.trim() ? `${existing.trimEnd()}\n\n${entry}` : entry
}

// Chip multi-select for the filter panel. Deliberately local rather than
// imported from the Pipeline board — the two pages stay independent.
function TagSelect({ label, options, selected, onChange, colorClass = "bg-[#1FAE5B]/10 text-[#0F6B3E] border-[#1FAE5B]/30" }: {
  label: string
  options: { value: string; label: string }[]
  selected: string[]
  onChange: (values: string[]) => void
  colorClass?: string
}) {
  const toggle = (value: string) =>
    onChange(selected.includes(value) ? selected.filter(s => s !== value) : [...selected, value])

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <label className="text-xs font-medium text-gray-600">{label}</label>
        {selected.length > 0 && (
          <button onClick={()=>onChange([])} className="text-[10px] text-gray-400 hover:text-gray-600 transition underline underline-offset-2">Clear</button>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {options.map(option => {
          const isSelected = selected.includes(option.value)
          return (
            <button
              key={option.value}
              onClick={()=>toggle(option.value)}
              aria-pressed={isSelected}
              className={`px-2.5 py-1 rounded-full text-xs border transition-all font-medium focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] focus:ring-offset-1 ${
                isSelected ? `${colorClass} border-transparent` : "bg-gray-50 text-gray-500 border-gray-200 hover:border-gray-300 hover:bg-gray-100"
              }`}
            >
              {isSelected && <span className="mr-1 text-[9px]">✓</span>}
              {option.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
const UGC_INPUT: React.CSSProperties = { width: "100%", fontSize: 12, padding: "8px 10px", borderRadius: 8, border: "1.5px solid #e5e7eb", background: "#f9fafb", color: "#111827", fontFamily: "inherit", boxSizing: "border-box", outline: "none" }
const UGC_LABEL: React.CSSProperties = { fontSize: 10, fontWeight: 600, color: "#6b7280" }

// Raw Files is filled automatically once a Granted post is saved to the
// brand's Google Drive (lib/post-tracker/raw-files.ts); it can still be typed.
// Shown only while rights are Granted — content without rights has no raw files.
function UgcFields({ driveLink, onDriveLink, rights, onRights, brandId, driveConnected }: {
  driveLink: string; onDriveLink: (v: string) => void; rights: string
  /** Per-post override; without it the deal's answer (profile header) is shown only. */
  onRights?: (v: string) => void
  brandId?: string; driveConnected: boolean | null
}) {
  const link = driveLink.trim()
  const granted = rights === "granted"
  return (
    <>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 8 }}>
    {granted && (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={UGC_LABEL}>Raw Files</div>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <input value={driveLink} onChange={e => onDriveLink(e.target.value)} placeholder="Link to the raw content" style={UGC_INPUT} />
        {/^https?:\/\//i.test(link) && (
          <a href={link} target="_blank" rel="noopener noreferrer" title="Open saved content" className="text-[#0F6B3E] hover:text-[#1FAE5B]">
            <IconLink size={14} />
          </a>
        )}
      </div>
    </div>
    )}
    {onRights && (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={UGC_LABEL}>Usage rights for this post</div>
      <select value={rights} onChange={e => onRights(e.target.value)} style={UGC_INPUT}>
        <option value="">Not discussed</option>
        <option value="granted">Granted</option>
        <option value="pending">Pending</option>
        <option value="not_granted">Not granted</option>
      </select>
    </div>
    )}
    </div>
    {rights === "granted" && driveConnected === false && (
      <div className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2 py-1.5 mt-1.5">
        Connect Google Drive so granted content is saved there and Raw Files fills in automatically.{" "}
        <a href={`/dashboard/settings/integrations${brandId ? `?brandId=${encodeURIComponent(brandId)}` : ""}`} className="font-semibold underline">Connect Drive</a>
      </div>
    )}
    {rights === "granted" && driveConnected === true && !link && (
      <div className="text-[10px] text-gray-400 mt-1">After Save Changes, the post is copied to Google Drive and Raw Files fills in automatically (reopen the card to see it).</div>
    )}
    </>
  )
}

// Strings, so half-typed input like "1." isn't lost.
type FormProduct = { name: string; qty: string; unitCost: string }
type ShopifyOrderSummary = {
  shopifyOrderId: string
  orderNumber: string
  adminUrl: string | null
  productSummary?: string | null
  priceBreakdown?: { total: string | null; discountCode: string | null }
}

function toFormProducts(products: OrderProduct[]): FormProduct[] {
  const lines = products.map(p => ({ name: p.name, qty: String(p.qty), unitCost: p.unitCost != null ? String(p.unitCost) : "" }))
  return lines.length ? lines : [{ name: "", qty: "1", unitCost: "" }]
}

/** Drops blank lines. null on a bad qty or cost, unless `lenient` (ignores it). */
function fromFormProducts(lines: FormProduct[], lenient = false): OrderProduct[] | null {
  const out: OrderProduct[] = []
  for (const l of lines) {
    if (!l.name.trim() && !l.unitCost.trim()) continue
    const qty = l.qty.trim() === "" ? 1 : Number(l.qty)
    const cost = l.unitCost.trim() === "" ? null : Number(l.unitCost.replace(/[$,\s]/g, ""))
    const badQty = !(Number.isFinite(qty) && qty > 0)
    const badCost = cost !== null && !(Number.isFinite(cost) && cost >= 0)
    if ((badQty || badCost) && !lenient) return null
    out.push({ name: l.name.trim(), qty: badQty ? 1 : qty, unitCost: badCost ? null : cost })
  }
  return out
}

function fmtMoney(v: number | null | undefined) {
  return v ? "$" + Math.round(v).toLocaleString() : "—"
}
// Completed is Posted + completed, not a stored column, so its tooltip text
// lives here. Interim wording until INS-037 makes Completed automatic.
const COMPLETED_COLUMN_INFO = {
  title: "Completed",
  description: "Collaboration finished. All required posts delivered.",
}

// ─── Column Info Tooltip — identical pattern to pipeline ──────────────────────
function ColumnInfoTooltip({ colKey, variant }: { colKey: ClosedColumn; variant: "dark" | "light" }) {
  const col = COLUMNS.find(c => c.key === colKey)
  if (!col) return null

  // The "light" variant is used on the two soft-header columns past the Exit
  // boundary, which are not the same colour — No post is red, Issues purple —
  // so it takes its tint from the column rather than assuming red.
  const isIssues    = colKey === "Issues"
  const borderColor = variant === "dark" ? "border-white/60"
                    : isIssues ? "border-purple-400/60" : "border-red-400/60"
  const textColor   = variant === "dark" ? "text-white"
                    : isIssues ? "text-purple-700" : "text-red-700"

  return (
    <InfoTooltip iconClassName={`${borderColor} ${textColor}`}>
      <p className="font-semibold text-gray-900 mb-1 text-[11px]">{col.title}</p>
      <p className="text-gray-600">{col.description}</p>
      {col.move && (
        <p className="mt-1.5 text-gray-400 border-t border-gray-100 pt-1.5">
          <span className="font-medium text-gray-500">Next → </span>{col.move}
        </p>
      )}
    </InfoTooltip>
  )
}

// ─── Post Tracker Card — consistent with pipeline card ────────────────────────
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
  containIntrinsicSize: "auto 180px",
}

// Late / Lost badge for a No post card (INS-015). Always the word plus the
// colour: brand amber for Late (still watched), grey for Lost (a loss, not an
// error, so not red).
// ─── Usage rights period (INS-040) ────────────────────────────────────────────
function rightsTimelineOf(inf: ClosedInfluencer) {
  return usageRightsTimeline(inf.usageRights, inf.usageRightsPeriod, usageRightsStart({
    postedAt: inf.postedAt,
    deliverables: getDeliverables(inf.paidCollabData),
    contentReceivedAt: inf.contentReceivedAt,
  }))
}

/** Card: only when it needs action — ending within 7 days, or ended. */
// ─── Ads (INS-046) ────────────────────────────────────────────────────────────
// Card badge for an ad code that expires within 7 days or has expired, and
// "Ads only, while permission lasts" when usage rights are No.
function AdCodeBadge({ inf }: { inf: ClosedInfluencer }) {
  const states = (inf.adCodes ?? []).map((c) => adCodeState(c))
  if (states.some((st) => st.kind === "expired")) {
    return <span title="An ad code has expired. Ask the creator for a new one before running the ad." className="text-[10px] text-red-700 bg-red-50 border border-red-200 rounded-full px-2 py-0.5 inline-block font-semibold">Ad code expired</span>
  }
  const ending = states.filter((st): st is Extract<typeof st, { kind: "ending" }> => st.kind === "ending")
  if (!ending.length) return null
  const d = Math.min(...ending.map((st) => st.daysLeft))
  return <span title="An ad code expires soon." className="text-[10px] text-[#7a5300] bg-[#F4B740]/20 border border-[#F4B740] rounded-full px-2 py-0.5 inline-block font-semibold">Ad code ends {d === 0 ? "today" : `in ${d}d`}</span>
}

const adsOnlyWhilePermission = (inf: ClosedInfluencer) => Boolean(inf.collab?.ads) && inf.usageRights === "not_granted"

function UsageRightsBadge({ inf }: { inf: ClosedInfluencer }) {
  const t = rightsTimelineOf(inf)
  if (!t || (t.kind !== "ending" && t.kind !== "ended")) return null
  return t.kind === "ended" ? (
    <span title={usageRightsTimelineText(t)} className="text-[10px] text-gray-700 bg-gray-100 border border-gray-300 rounded-full px-2 py-0.5 inline-block font-semibold">
      Rights ended
    </span>
  ) : (
    <span title={usageRightsTimelineText(t)} className="text-[10px] text-[#7a5300] bg-[#F4B740]/20 border border-[#F4B740] rounded-full px-2 py-0.5 inline-block font-semibold">
      Rights end {t.daysLeft === 0 ? "today" : `in ${t.daysLeft}d`}
    </span>
  )
}

/** Profile: the end date, or a reminder while "Not discussed yet". */
function UsageRightsNotice({ t }: { t: UsageRightsTimeline }) {
  const warn = t.kind === "not-set" || t.kind === "ending" || t.kind === "ended"
  return (
    <div style={{ marginTop: 8, fontSize: 11, fontWeight: 500, color: warn ? "#7a5300" : "#4b5563", background: warn ? "#FEF6E4" : undefined, border: warn ? "1px solid #F4B740" : undefined, borderRadius: 8, padding: warn ? "4px 10px" : 0, display: "inline-block" }}>
      {usageRightsTimelineText(t)}
    </div>
  )
}

function NoPostBadge({ inf }: { inf: ClosedInfluencer }) {
  if (inf.noPostLostAt) {
    return (
      <span title={LOST_TOOLTIP}
        className="text-[10px] text-gray-700 bg-gray-100 border border-gray-300 rounded-full px-2 py-0.5 inline-block font-semibold">
        Lost
      </span>
    )
  }
  const day = noPostDays(inf.noPostSince ? new Date(inf.noPostSince) : null)
  return (
    <span title={LATE_TOOLTIP}
      className="text-[10px] text-[#7a5300] bg-[#F4B740]/20 border border-[#F4B740] rounded-full px-2 py-0.5 inline-block font-semibold">
      {day === null ? "Late" : `Late · day ${day}`}
    </span>
  )
}

// ─── Posts progress (INS-036) ─────────────────────────────────────────────────
// "Posts: 2 of 5" with a bar and each format, counted from the deal's slots.
// Older deals (no deal saved) count their deliverables, or 1, and show "Check
// post count" until someone confirms them through Edit deal.
function postsView(inf: ClosedInfluencer) {
  const ugc = isUgcOnly(inf.campaignType) || isUgcDeal(inf.campaignType)
  if (inf.deal && dealTotal(inf.deal) > 0) {
    const p = dealProgress(inf.deal, inf.paidCollabData, ugc)
    const platforms = platformStatuses(p.lines)
    return {
      ugc, required: p.required, delivered: p.delivered, detail: formatProgressLine(p.lines), unchecked: !inf.deal.confirmed,
      platformLine: platforms.length > 1 ? platformStatusLine(platforms, ugc) : "",
      missingPlatforms: missingAfterDelivery(inf, platforms, ugc),
    }
  }
  const p = postsProgress(inf.paidCollabData, inf.postUrl, ugc, inf.driveLink)
  return { ugc, required: p.required, delivered: p.delivered, detail: "", unchecked: !inf.deal, platformLine: "", missingPlatforms: [] as { label: string; day: number }[] }
}

// Per-platform No post (INS-042): 10+ days after delivery, a platform of a
// cross-posted deal with nothing on it is flagged on its own, even while the
// card sits in Posted because another platform delivered.
function missingAfterDelivery(inf: ClosedInfluencer, platforms: PlatformStatus[], ugc: boolean) {
  if (ugc || platforms.length < 2 || !inf.deliveredAt) return []
  const day = noPostDays(new Date(inf.deliveredAt))
  if (day === null || day < NO_POST_AFTER_DAYS) return []
  return platforms.filter((r) => r.delivered === 0).map((r) => ({ label: r.label, day }))
}

// ─── Affiliate link / code missing (INS-045) ─────────────────────────────────
// The link and code are optional at the move and typed later in the
// Attribution tab; until then the card says what's missing.
function AffiliateMissingBadge({ inf }: { inf: ClosedInfluencer }) {
  if (!inf.collab?.affiliate) return null
  const setup = inf.collab.affiliateSetup ?? setupFromMethod(inf.collab.affiliate, ["instagram", "facebook", "youtube", "tiktok"])
  const miss = missingAttribution(setup, { affiliateLink: inf.affiliateLink, coupon: inf.coupon })
  if (!miss.link && !miss.code) return null
  const text = miss.link && miss.code ? "Affiliate link & code missing" : miss.link ? "Affiliate link missing" : "Discount code missing"
  return (
    <span
      className="text-[10px] text-[#7a5300] bg-[#F4B740]/20 border border-[#F4B740] rounded-full px-2 py-0.5 inline-block font-semibold"
      title="Add it in the creator's Attribution tab so their sales are tracked."
    >
      {text}
    </span>
  )
}

/** "$500 + 10%" or "$500 + $5/sale" (INS-045). */
function dealRateText(inf: ClosedInfluencer): string {
  if (!inf.commissionFixed) return formatDealRate(inf.agreedRate, inf.commissionRate, inf.currency)
  const per = formatMoney(inf.commissionFixed, inf.currency) + "/sale"
  return inf.agreedRate ? formatDealRate(inf.agreedRate, null, inf.currency) + " + " + per : per
}

function PostsProgress({ inf, compact = false }: { inf: ClosedInfluencer; compact?: boolean }) {
  if (isNoPostRequired(inf.campaignType)) {
    return (
      <span className="text-[10px] text-gray-600 bg-gray-100 rounded-full px-2 py-0.5 inline-block font-medium" title="Seeding: no post is owed.">
        No post required
      </span>
    )
  }
  const v = postsView(inf)
  const pct = v.required ? Math.min(100, Math.round((v.delivered / v.required) * 100)) : 0
  const done = v.delivered >= v.required
  return (
    <div className={compact ? "w-full" : ""} style={compact ? undefined : { display: "flex", flexDirection: "column", gap: 4 }}>
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className={`${compact ? "text-[10px]" : "text-xs"} font-semibold ${done ? "text-[#0F6B3E]" : "text-gray-700"}`}>
          {v.ugc ? "Content" : "Posts"}: {v.delivered} of {v.required}
        </span>
        {v.unchecked && (
          <span
            className="text-[10px] text-[#7a5300] bg-[#F4B740]/20 border border-[#F4B740] rounded-full px-1.5 py-px font-semibold"
            title="This count comes from before posts were set per format. Open the creator's Post tab and use Edit deal to confirm it."
          >
            Check post count
          </span>
        )}
      </div>
      <div className={`${compact ? "mt-1 h-1" : "h-1.5"} w-full rounded-full bg-gray-100 overflow-hidden`} role="progressbar" aria-valuenow={v.delivered} aria-valuemin={0} aria-valuemax={v.required}>
        <div className={`h-full rounded-full ${done ? "bg-[#1FAE5B]" : "bg-[#F4B740]"}`} style={{ width: `${pct}%` }} />
      </div>
      {v.detail && <p className={`${compact ? "mt-1 text-[10px]" : "text-[11px]"} text-gray-500 leading-snug`}>{v.detail}</p>}
      {v.platformLine && <p className={`${compact ? "mt-0.5 text-[10px]" : "text-[11px]"} text-gray-600 font-medium leading-snug`}>{v.platformLine}</p>}
      {v.missingPlatforms.length > 0 && (
        <div className={`flex flex-wrap gap-1 ${compact ? "mt-1" : ""}`}>
          {v.missingPlatforms.map((m) => (
            <span
              key={m.label}
              className="text-[10px] text-[#7a5300] bg-[#F4B740]/20 border border-[#F4B740] rounded-full px-1.5 py-px font-semibold"
              title={`Delivered ${m.day} days ago and nothing posted on ${m.label} yet. Still watched: a post on ${m.label} clears this.`}
            >
              No post on {m.label} · day {m.day}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/** The deal to start Edit deal from: the saved one, or older data mapped onto the creator's platform. */
function initialDeal(inf: ClosedInfluencer): DealInput {
  if (inf.deal) return { platforms: inf.deal.platforms, posts: inf.deal.posts }
  const platform = dealPlatformFor(inf.platform) ?? "instagram"
  if (isNoPostRequired(inf.campaignType)) return { platforms: [platform], posts: {} }
  const required = postsProgress(inf.paidCollabData, inf.postUrl).required
  const firstFormat = DEAL_PLATFORMS.find((p) => p.id === platform)!.formats[0].id
  return { platforms: [platform], posts: { [platform]: { [firstFormat]: Math.min(required, MAX_PER_FORMAT) } } }
}

// ─── Add Paid later (INS-044) ─────────────────────────────────────────────────
// e.g. the brand pays for usage rights after the deal. The fee is required.
function AddPaidDialog({ inf, onSave, onCancel }: {
  inf: ClosedInfluencer
  onSave: (agreedRate: number, currency: string) => Promise<boolean>
  onCancel: () => void
}) {
  const workspaceCurrency = useWorkspaceCurrency()
  const [picked, setPicked] = useState<string | null>(isCurrencyCode(inf.currency) ? inf.currency : null)
  const currency = picked ?? workspaceCurrency ?? "USD"
  const [fee, setFee] = useState("")
  const [saving, setSaving] = useState(false)
  const parsed = Number(fee.replace(/[$,\s]/g, ""))
  const valid = fee.trim() !== "" && Number.isFinite(parsed) && parsed > 0
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onCancel])
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-3 sm:p-4" onClick={onCancel}>
      <div className="bg-white rounded-2xl shadow-2xl w-[440px] max-w-[calc(100vw-2rem)]" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 pt-5 pb-3 border-b border-gray-100">
          <h2 className="text-base font-semibold text-gray-900">Add Paid · {inf.influencer}</h2>
          <p className="text-xs text-gray-500 mt-0.5">A flat fee on top of {collabLabel(inf.collab)}, for example for usage rights. Saved in History.</p>
        </div>
        <div className="px-5 py-4">
          <p className="text-[11px] font-semibold text-gray-600 mb-1.5">Flat fee</p>
          <div className="flex items-center gap-1.5">
            <CurrencyPicker value={currency} onChange={setPicked} />
            <div className={`flex-1 flex items-center h-9 px-3 bg-white border rounded-lg ${!valid ? "border-[#F4B740] ring-1 ring-[#F4B740]/40" : "border-gray-200 focus-within:border-green-500"}`}>
              <input
                autoFocus
                value={fee}
                inputMode="decimal"
                placeholder="e.g. 500"
                aria-invalid={!valid}
                onChange={(e) => setFee(e.target.value)}
                className="flex-1 min-w-0 text-xs text-gray-700 bg-transparent focus:outline-none"
              />
            </div>
          </div>
          <p className={`text-[11px] mt-1.5 ${!valid ? "text-[#7a5300] font-medium" : "text-gray-400"}`}>
            {!valid ? "Enter the fee to continue" : "The Payment tab appears once Paid is added."}
          </p>
        </div>
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-gray-100 bg-gray-50 rounded-b-2xl">
          <p className={`text-[11px] ${!valid ? "text-amber-600 font-medium" : "text-gray-400"}`}>{!valid ? "Enter the fee amount to continue" : ""}</p>
          <div className="flex gap-2">
            <button type="button" onClick={onCancel} className="px-4 py-2 text-sm font-medium text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-50">Cancel</button>
            <button
              type="button"
              disabled={!valid || saving}
              onClick={async () => { setSaving(true); const ok = await onSave(parsed, currency); setSaving(false); if (ok) onCancel() }}
              className="px-4 py-2 text-sm font-medium text-white bg-green-500 rounded-lg hover:bg-green-600 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {saving ? "Saving…" : "Add Paid"}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Add Affiliate later (INS-045) ────────────────────────────────────────────
// Any stage. Methods per platform of the deal; commission optional.
function AddAffiliateDialog({ inf, onSave, onCancel }: {
  inf: ClosedInfluencer
  onSave: (input: AddAffiliateInput) => Promise<boolean>
  onCancel: () => void
}) {
  const platforms = inf.deal?.platforms?.length ? inf.deal.platforms : [dealPlatformFor(inf.platform) ?? "instagram"]
  const [setup, setSetup] = useState<AffiliateSetup>({})
  const eff = setupForPlatforms(setup, platforms)
  const [type, setType] = useState<CommissionType>("percent")
  const [commission, setCommission] = useState("")
  const parsed = parseCommission(type, commission)
  const valid = !Number.isNaN(parsed)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onCancel])
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-3 sm:p-4" onClick={onCancel}>
      <div className="bg-white rounded-2xl shadow-2xl w-[560px] max-w-[calc(100vw-2rem)] max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 pt-5 pb-3 border-b border-gray-100">
          <h2 className="text-base font-semibold text-gray-900">Add Affiliate · {inf.influencer}</h2>
          <p className="text-xs text-gray-500 mt-0.5">Earns a commission on each sale: a fixed amount ($) or a percentage (%). Saved in History.</p>
        </div>
        <div className="px-5 py-4 -ml-6">
          <AffiliateSetupEditor platforms={platforms} value={eff} onChange={(n) => setSetup((prev) => ({ ...prev, ...n }))} />
        </div>
        <div className="px-5 pb-4">
          <CommissionInput type={type} onType={setType} value={commission} onChange={setCommission} valid={valid} />
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-gray-100 bg-gray-50 rounded-b-2xl">
          <button type="button" onClick={onCancel} className="px-4 py-2 text-sm font-medium text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-50">Cancel</button>
          <button
            type="button"
            disabled={!valid || saving}
            onClick={async () => {
              setSaving(true)
              const ok = await onSave({
                affiliateSetup: eff,
                commissionRate: type === "percent" ? parsed : null,
                commissionFixed: type === "fixed" ? parsed : null,
              })
              setSaving(false)
              if (ok) onCancel()
            }}
            className="px-4 py-2 text-sm font-medium text-white bg-green-500 rounded-lg hover:bg-green-600 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? "Saving…" : "Add Affiliate"}
          </button>
        </div>
      </div>
    </div>
  )
}

function EditDealDialog({ inf, onSave, onCancel }: {
  inf: ClosedInfluencer
  onSave: (deal: DealInput) => Promise<boolean>
  onCancel: () => void
}) {
  const [deal, setDeal] = useState<DealInput>(() => initialDeal(inf))
  const [saving, setSaving] = useState(false)
  const needsPosts = !isNoPostRequired(inf.campaignType)
  const blocked = dealBlockReason(deal, needsPosts)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onCancel])
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-3 sm:p-4" onClick={onCancel}>
      <div className="bg-white rounded-2xl shadow-2xl w-[640px] max-w-[calc(100vw-2rem)] max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between px-4 sm:px-6 pt-5 pb-4 border-b border-gray-100">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Edit deal · {inf.influencer}</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              The posts this creator owes. Posts already logged are kept. The change is saved in History.
            </p>
          </div>
          <button onClick={onCancel} className="text-gray-400 hover:text-gray-600 transition ml-4 mt-0.5" aria-label="Close"><IconX size={18} /></button>
        </div>
        <div className="pt-4">
          <DealPostsEditor value={deal} onChange={setDeal} needsPosts={needsPosts} ugc={isUgcOnly(inf.campaignType) || isUgcDeal(inf.campaignType)} profilePlatform={dealPlatformFor(inf.platform)} />
        </div>
        <div className="sticky bottom-0 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 px-4 sm:px-6 py-3 border-t border-gray-100 bg-gray-50 rounded-b-2xl">
          <p className={`text-[11px] ${blocked ? "text-amber-600 font-medium" : "text-gray-400"}`}>{blocked ?? "Completed moves only once every post is in."}</p>
          <div className="flex items-center justify-end gap-2">
            <button onClick={onCancel} className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700 rounded-lg border border-gray-200 bg-white transition">Cancel</button>
            <button
              onClick={async () => { setSaving(true); const ok = await onSave(deal); setSaving(false); if (ok) onCancel() }}
              disabled={Boolean(blocked) || saving}
              title={blocked ?? undefined}
              className="px-5 py-2 text-sm font-medium text-white bg-green-500 rounded-lg hover:bg-green-600 transition disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {saving ? "Saving…" : "Save deal"}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function PostTrackerCardBase({ inf, onOpen, onMove, onComplete, canApproveInfluencers }: {
  inf: ClosedInfluencer
  onOpen: (inf: ClosedInfluencer) => void
  onMove: (id: string, col: ClosedColumn) => void
  /** "Mark as completed" — moves a Posted row into the Completed column. */
  onComplete: (id: string) => void
  canApproveInfluencers: boolean
}) {
  const nextStage  = NEXT_STAGE[inf.closedStatus]
  const isExit     = inf.closedStatus === "No post"
  const isIssue    = inf.closedStatus === "Issues"
  // "Issues" is deliberately NOT terminal: the row is stalled, not finished,
  // and the whole point is that it moves back into the flow once resolved. It
  // simply has no single forward step (NEXT_STAGE is null), so the quick-move
  // button is absent and the dropdown or a drag is the way out.
  const isTerminal = inf.closedStatus === "Posted" || isExit
  const showNoPost = !isTerminal && canQuickMarkNoPost(inf.closedStatus)
  // A blocker can appear at any point in fulfilment — a wrong address before
  // shipping, a failed delivery after — so this is offered from every active
  // stage, unlike "No post" which only makes sense once the product landed.
  // Not offered from Issues itself (already there) or the terminal stages.
  const showIssues = !isTerminal && !isIssue
  // "Mark as completed" for a Posted card that isn't Completed yet; its
  // progress shows as "Posts: x of N" below (INS-036).
  const showComplete = inf.closedStatus === "Posted" && !inf.completed

  return (
    <div style={OFFSCREEN_SKIP} className={`bg-white border rounded-lg p-2.5 hover:shadow-md transition-shadow ${
      isExit ? "border-red-100 bg-red-50/30" :
      isIssue ? "border-purple-100 bg-purple-50/30" : "border-gray-200"
    }`}>
      {/* Clickable body — same layout as pipeline card */}
      <div className="cursor-pointer" onClick={() => onOpen(inf)}>
        {/* Avatar + name/handle — same block as the Pipeline card. The image is
            the persisted Cloudinary URL already on this row; nothing extra is
            fetched or uploaded here, and ProfilePicture owns the fallback. */}
        <div className="flex items-center gap-2 mb-1.5">
          <ProfilePicture
            src={inf.profileImageUrl ?? undefined}
            name={inf.influencer}
            handle={inf.handle}
            size={28}
          />
          <div className="flex flex-col text-[13px] leading-tight min-w-0">
            <span className="truncate font-medium text-gray-900">{inf.influencer}</span>
            <span className="truncate text-[11px] text-gray-500">@{inf.handle}</span>
          </div>
        </div>

        {/* Compact info line — platform icon (name on hover), followers,
            engagement and location share one row instead of two. */}
        <div className="flex items-center gap-1.5 text-[11px] text-gray-500 min-w-0">
          <span title={getPlatformLabel(inf.platform) || undefined} className="inline-flex shrink-0 items-center">
            <PlatformIcon platform={inf.platform} size={13} className="shrink-0" />
          </span>
          <span className="shrink-0">{inf.followers || "—"}</span>
          <span className="shrink-0 text-gray-300">·</span>
          <span className="shrink-0">{inf.engagementRate || "—"} eng</span>
          <span className="shrink-0 text-gray-300">·</span>
          <span className="flex min-w-0 items-center gap-0.5">
            <IconLocation size={10} className="shrink-0" /><span className="truncate">{inf.location || "—"}</span>
          </span>
        </div>

        {/* Campaign badge + status pill share ONE row.
            They were stacked blocks, each with its own mt-2, so a card that had
            both was a row taller than one that had only the badge. Same shape
            the Pipeline card already uses for its two badges: the row owns the
            spacing, the pills keep their own styling, and it wraps rather than
            overflowing on a narrow column. */}
        <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
          <CampaignBadge type={inf.campaignType} collab={inf.collab} />
          {inf.closedStatus === "Delivered" && !inf.postedAt && (isNoPostRequired(inf.campaignType) ? (
            <span
              className="text-[10px] text-gray-600 bg-gray-100 rounded-full px-2 py-0.5 inline-block font-medium"
              title="Seeding: no post is owed. After 10 days without a post the card moves to No post so you can see who didn't post, but it never counts as Lost. If they post, it moves to Posted."
            >
              ✓ No post required
            </span>
          ) : (
            <span className="text-[10px] text-amber-600 bg-amber-50 rounded-full px-2 py-0.5 inline-block font-medium">
              ⚠️ Awaiting content
            </span>
          ))}
          {inf.closedStatus === "Posted" && inf.completed && (
            <span className="text-[10px] text-green-600 bg-green-50 rounded-full px-2 py-0.5 inline-flex items-center gap-1 font-medium">
              <IconCircleCheck size={10}/> Completed
            </span>
          )}
          {inf.needsReview && !inf.completed && (
            <span
              className="text-[10px] text-violet-700 bg-violet-50 rounded-full px-2 py-0.5 inline-block font-medium"
              title="A new post landed. Set its Content Status (Approved, Revision requested or N/A) to clear this."
            >
              👀 Needs review
            </span>
          )}
          {isExit && <NoPostBadge inf={inf} />}
          <UsageRightsBadge inf={inf} />
          <AffiliateMissingBadge inf={inf} />
          <AdCodeBadge inf={inf} />
          {adsOnlyWhilePermission(inf) && (
            <span title={ADS_ONLY_TIP} className="text-[10px] text-gray-700 bg-gray-100 border border-gray-300 rounded-full px-2 py-0.5 inline-block font-semibold">{ADS_ONLY_NOTE}</span>
          )}
          {isIssue && (
            <span className="text-[10px] text-purple-600 bg-purple-50 rounded-full px-2 py-0.5 inline-flex items-center gap-1 font-medium">
              <IconAlertTriangle size={10}/> Needs attention
            </span>
          )}
        </div>
        {/* Posts owed and delivered (INS-036). Completed cards already say so;
            Seeding says "No post required" in Delivered above. */}
        {!inf.completed && !(isNoPostRequired(inf.campaignType) && inf.closedStatus === "Delivered") && (
          <div className="mt-1.5"><PostsProgress inf={inf} compact /></div>
        )}
      </div>

      {/* Stage action buttons — the shared StageActionButton, same component the
          pipeline cards use. `nextStage` is computed per card, so the tooltip
          names the status this post actually advances to.

          flex-wrap, not nowrap: a Delivered card now carries three actions
          (advance, Issues, No post) and at a 240px column width three
          truncated labels are unreadable. They wrap to a second line instead,
          each staying wide enough to read. */}
      {/* Posted → Completed happens automatically once every required post is
          delivered (INS-037). This button is for a card that isn't there yet:
          it shows how many posts are missing, and owners/managers can
          complete it early with a reason. */}
      {showComplete && (
        <div className="flex flex-wrap gap-1.5 mt-2 pt-1.5 border-t border-gray-100">
          <StageActionButton
            destination="Completed"
            label="Mark as completed"
            tone="forward"
            disabled={!canApproveInfluencers}
            disabledReason="Only Owners and Managers can update post status"
            icon={<IconCircleCheck size={11} className="flex-shrink-0"/>}
            // Not every post in yet: the handler shows "N of M posts delivered"
            // and only completes with a reason (INS-037).
            onClick={e => { e.stopPropagation(); if (!canApproveInfluencers) return; onComplete(inf.id) }}
          />
        </div>
      )}
      {!isTerminal && (nextStage || showNoPost || showIssues) && (
        <div className="flex flex-wrap gap-1.5 mt-2 pt-1.5 border-t border-gray-100">
          {nextStage && (
            <StageActionButton
              destination={nextStage === "Posted" && isUgcContentOnly(inf.collab) ? "Content received" : nextStage}
              label={`Move post to ${nextStage}`}
              tone="forward"
              disabled={!canApproveInfluencers}
              disabledReason="Only Owners and Managers can update post status"
              icon={<IconArrowRight size={11} className="flex-shrink-0"/>}
              onClick={e => { e.stopPropagation(); if (!canApproveInfluencers) return; onMove(inf.id, nextStage) }}
            />
          )}
          {showIssues && (
            <StageActionButton
              destination="Issues"
              label="Move post to Issues"
              tone="warning"
              disabled={!canApproveInfluencers}
              disabledReason="Only Owners and Managers can update post status"
              icon={<IconAlertTriangle size={11} className="flex-shrink-0"/>}
              onClick={e => { e.stopPropagation(); if (!canApproveInfluencers) return; onMove(inf.id, "Issues") }}
            />
          )}
          {showNoPost && (
            <StageActionButton
              destination="No post"
              label="Move post to No post"
              tone="danger"
              disabled={!canApproveInfluencers}
              disabledReason="Only Owners and Managers can update post status"
              icon={<IconX size={11} className="flex-shrink-0"/>}
              onClick={e => { e.stopPropagation(); if (!canApproveInfluencers) return; onMove(inf.id, "No post") }}
            />
          )}
        </div>
      )}
    </div>
  )
}

// ─── Droppable / Draggable ────────────────────────────────────────────────────
/** Same reasoning as the Pipeline board's card memo. */
const PostTrackerCard = memo(PostTrackerCardBase, (prev, next) =>
  prev.inf === next.inf &&
  prev.canApproveInfluencers === next.canApproveInfluencers &&
  prev.onOpen === next.onOpen &&
  prev.onMove === next.onMove &&
  prev.onComplete === next.onComplete
)

function DroppableColumn({ id, children, isExit }: { id: string; children: React.ReactNode; isExit?: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id })
  return (
    <div ref={setNodeRef}
      className={`flex flex-col gap-3 h-full transition-all rounded-lg ${
        isOver ? (isExit ? "bg-red-50" : "bg-gray-50") : ""
      }`}>
      {children}
    </div>
  )
}
function DraggableCard({ id, children, onClick, disabled }: { id: string; children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id, disabled })
  const style = transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined
  return (
    <div ref={setNodeRef} style={style}
      title={disabled ? "Only Owners and Managers can update post status" : undefined}
      className={`${disabled ? "cursor-not-allowed opacity-60" : "cursor-grab active:cursor-grabbing"} ${isDragging ? "opacity-50" : ""}`}
      onClick={onClick} {...listeners} {...attributes}>
      {children}
    </div>
  )
}

// ─── Profile Drawer — structure mirrors Pipeline's InfluencerProfileSidebar ──
// Tabs: Basic, Order, Post, Stats, History (same names/order/behavior as Pipeline).
// Derived from COLUMNS rather than hand-listed, so a column added to the board
// appears in the drawer's dropdown too. It was a separate literal, which is
// exactly how a new column would have been silently missing here.
/** The stage's display name: "Posted" reads "Posted / Content received" (INS-048). */
const stageViewLabel = (s: StageView) => COLUMNS.find((c) => c.key === s)?.title ?? s
const STAGE_OPTIONS: StageView[] = withCompleted<StageView>(COLUMNS.map((c) => c.key), (k) => k, "Completed")
const PROFILE_TABS = ["Basic", "Order", "Post", "Stats", "Paid collab details", "History", "Attribution"]
// Display order; Attribution (6) sits after Order without renumbering the others.
const PROFILE_TAB_ORDER = [0, 1, 6, 2, 3, 4, 5]

// The Order tab's "Order Status" field is the same underlying stage as the
// Stage dropdown above it, just scoped to the order-fulfillment steps and
// spelled the way an order-status field reads. It drives the SAME
// onColumnChange path rather than a separate write, so the two controls can
// never disagree about what stage this influencer is actually in.
const ORDER_STATUS_TO_STAGE: Record<string, ClosedColumn> = {
  pending: "For Order Creation",
  shipped: "In-Transit",
  delivered: "Delivered",
}
const STAGE_TO_ORDER_STATUS: Partial<Record<ClosedColumn, string>> = {
  "For Order Creation": "pending",
  "In-Transit": "shipped",
  "Delivered": "delivered",
  "Posted": "delivered",
}

/**
 * How many bulk column writes may be in flight at once.
 *
 * Matches the Pipeline board. Two, not unbounded: the Prisma pool is capped at
 * connection_limit=3, so a request per selected row queues against three
 * connections and crosses the 10s pool timeout.
 */
const BULK_CONCURRENCY = 2

function ProfileDrawer({ inf, brandId, onClose, onNotify, onStageSelect, onDealChange, onUsageRightsChange, onAddAffiliate, onAddPaid, onAdCodesChange, onPostDetailsChange, onRefreshMetrics, onOrderDetailsChange, onPaymentChange, canApproveInfluencers, subscriptionStatus, initialTab = 0, focusPostUrl = false, onContentChanged }: {
  /** UGC content arrived or was removed: refresh the board. */
  onContentChanged?: () => void
  inf: ClosedInfluencer; brandId?: string; onClose: () => void
  /**
   * Report a save through the PAGE's notification dock.
   *
   * This drawer used to own a `.drawer-toast` positioned `absolute` inside the
   * panel, so every message it raised was anchored to the panel rather than to
   * the dashboard — it sat over the panel's own content and read as part of it.
   * Handing the message up means it lands in the one dock every other module
   * uses, which also steps aside from this panel (`.notice-dock-top` in
   * app/globals.css).
   */
  onNotify: (msg: string, type?: "success" | "error") => void
  onStageSelect: (id: string, stage: StageView) => Promise<boolean>
  /** "Edit deal" (INS-036). */
  onDealChange: (id: string, deal: DealInput) => Promise<boolean>
  /** Usage rights Yes / No (INS-039). */
  onUsageRightsChange: (id: string, patch: UsageRightsPatch) => Promise<boolean>
  onAddAffiliate: (id: string, input: AddAffiliateInput) => Promise<boolean>
  onAddPaid: (id: string, agreedRate: number, currency: string) => Promise<boolean>
  onAdCodesChange: (id: string, adCodes: AdCode[]) => Promise<boolean>
  onPostDetailsChange: (id: string, fields: PostDetailsFields, options?: { markPosted?: boolean }) => Promise<UpdateColumnResult>
  /** Fetches Likes/Comments/Views from the saved post link(s). */
  onRefreshMetrics: (id: string) => Promise<PostMetricsResult>
  onOrderDetailsChange: (id: string, fields: OrderDetailsFields) => Promise<boolean>
  onPaymentChange: (inf: ClosedInfluencer, payment: PaidCollabPayment) => Promise<boolean>
  canApproveInfluencers: boolean
  subscriptionStatus?: string
  /** Tab to open on — used by the "Go to Post Details" warning action */
  initialTab?: number
  /** Focus + scroll the Post URL field once the drawer opens */
  focusPostUrl?: boolean
}) {
  const [profileTab, setProfileTab] = useState(initialTab)
  // Load the Attribution and Stats tabs in the background as the drawer opens,
  // so they are ready when clicked instead of starting to load then.
  useEffect(() => { prefetchAttribution(brandId, inf.id); prefetchStats(brandId, inf.id); prefetchHistory(brandId, inf.id) }, [brandId, inf.id])
  const [showEmailModal, setShowEmailModal] = useState(false)

  const [savingPost, setSavingPost] = useState(false)
  const postUrlRef = useRef<HTMLInputElement>(null)
  // How the Post URL currently in the field got there. Only drives the hint
  // under the input; the value itself is ordinary form state either way.
  const [postUrlOrigin, setPostUrlOrigin] = useState<"stored" | "detected" | "dropped">("stored")
  // True while a drag is over the field, for the drop affordance.
  const [urlDropActive, setUrlDropActive] = useState(false)
  // Mirrors the Post URL currently in the form — see handleDetectedPost.
  const postUrlValueRef = useRef("")
  // Forwarded to the page's dock — see onNotify above. Same call sites, same
  // messages, same timing; only where it renders changed.
  const showToast = (msg: string, type?: "success" | "error") => onNotify(msg, type)

  // Land the user directly on the Post URL field when sent here from the
  // "Cannot Move to Posted" warning.
  useEffect(() => {
    if (!focusPostUrl) return
    const t = setTimeout(() => {
      postUrlRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })
      postUrlRef.current?.focus()
    }, 120)
    return () => clearTimeout(t)
  }, [focusPostUrl])

  const avgs = useMissingAverages(brandId, inf.id, inf.avgLikes, inf.avgComments, inf.avgViews)
  // Yes → No asks first (INS-041): saved Drive files go to the trash.
  const [removeRights, setRemoveRights] = useState<{ scope: "deal" } | { scope: "post"; index: number } | null>(null)
  const rightsTimeline = rightsTimelineOf(inf)
  // Payment only with the Paid add-on (INS-038).
  const showPaidCollabTab = inf.collab?.paid === true

  // If the collab type changes (from Pipeline) while this tab is open and it's
  // no longer a paid type, fall back to Basic instead of showing an empty tab.
  useEffect(() => {
    if (profileTab === 4 && !showPaidCollabTab) setProfileTab(0)
  }, [showPaidCollabTab, profileTab])

  // product_details is a JSON store shared by several features (pipeline
  // stage tracking, Shopify order metadata, and this tab's own note/tracking
  // fields) — parse it once, up front, so nothing below has to guess.
  // Legacy plain text predating this JSON convention is rescued into `note`
  // rather than silently dropped (mirrors the same fallback in the PATCH
  // route's safeParse, so client and server never disagree on this).
  const savedProductDetails = (() => {
    const raw = inf.productDetails || ""
    if (!raw) return {}
    try { return JSON.parse(raw) } catch { return { note: raw } }
  })()

  // Shared by the initial state and the Order tab's Cancel button, so
  // "discard my edits" reverts to exactly what was last loaded, not some
  // separately-maintained copy of the same defaults.
  const buildOrderData = () => ({
    products: toFormProducts(orderProductsOf(savedProductDetails)),
    trackingNumber: inf.trackingNumber || "", shippedAt: inf.shippedAt ? inf.shippedAt.slice(0,10) : "",
    deliveredAt: inf.deliveredAt ? inf.deliveredAt.slice(0,10) : "", currency: inf.currency || "USD",
  })
  const [orderData, setOrderData] = useState(buildOrderData)
  const [savingOrder, setSavingOrder] = useState(false)

  // Notes reuses updateOrderDetails' PATCH path for its optimistic-update/rollback handling.
  const [notesValue, setNotesValue] = useState(inf.notes || "")
  // Notes can change from outside the drawer — a move to Issues appends the
  // required issue note — so pick that up without a refresh or remount.
  const [syncedNotes, setSyncedNotes] = useState(inf.notes || "")
  // Last saved text — what Cancel restores and what "changed" is measured against.
  const [savedNotes, setSavedNotes] = useState(inf.notes || "")
  if ((inf.notes || "") !== syncedNotes) {
    setSyncedNotes(inf.notes || "")
    setNotesValue(inf.notes || "")
    setSavedNotes(inf.notes || "")
  }
  const [savingNotes, setSavingNotes] = useState(false)
  const [fetchingMetrics, setFetchingMetrics] = useState(false)
  // Shared by the initial state and the Post tab's Cancel, like buildOrderData.
  const buildPostData = () => ({
    postUrl: inf.postUrl || "", postedAt: inf.postedAt ? inf.postedAt.slice(0,10) : "",
    likes: inf.likesCount ? String(inf.likesCount) : "", comments: inf.commentsCount ? String(inf.commentsCount) : "",
    views: inf.viewsCount ? String(inf.viewsCount) : "",
    scriptStatus: inf.scriptStatus || "", contentStatus: inf.contentStatus || "",
    internalRating: inf.internalRating ? String(inf.internalRating) : "",
    usageRights: inf.usageRights || "", driveLink: inf.driveLink || "",
  })
  const [postData, setPostData] = useState(buildPostData)
  postUrlValueRef.current = postData.postUrl

  // Campaign deliverables — the same paidCollab.deliverables array the Pipeline
  // hand-over writes (lib/deliverables). One post link per deliverable is
  // edited here and saved by the Post tab's Update; the row-level Post URL
  // (which predates deliverables) seeds the first one.
  const buildDeliverableDrafts = () => {
    // Deal slots (INS-036) carry their own links: the row-level Post URL may be
    // a bonus post, so it only seeds the first entry of an older deal.
    const tagged = getDeliverables(inf.paidCollabData).some(d => d.platform)
    const list = getDeliverables(inf.paidCollabData).map((d, i) => ({ ...d, postUrl: tagged ? (d.postUrl ?? "") : deliverablePostUrl(d, i, inf.postUrl) }))
    // Rows saved before per-deliverable metrics kept them on the row only. Like
    // the legacy Post URL, those belong to the first deliverable, so the total
    // does not drop to zero the first time the form is saved.
    const hasOwnMetrics = list.some(d => d.likes != null || d.comments != null || d.views != null)
    if (list.length && !tagged && !hasOwnMetrics && (inf.likesCount || inf.commentsCount || inf.viewsCount)) {
      list[0] = {
        ...list[0],
        likes: inf.likesCount || null,
        comments: inf.commentsCount || null,
        views: inf.viewsCount || null,
        postDate: list[0].postDate || (inf.postedAt ? inf.postedAt.slice(0, 10) : ""),
      }
    }
    return list
  }
  const [deliverableDrafts, setDeliverableDrafts] = useState<CampaignDeliverable[]>(buildDeliverableDrafts)
  const resetPostForm = () => {
    setPostData(buildPostData())
    setDeliverableDrafts(buildDeliverableDrafts())
  }
  const deliverableDraftsRef = useRef(deliverableDrafts)
  deliverableDraftsRef.current = deliverableDrafts
  const hasDeliverables = deliverableDrafts.length > 0
  // Bonus posts (INS-043): untagged entries on a deal with slots. They count
  // toward the post rate (any link moves the card to Posted) but never toward
  // posts required (postsProgress / dealProgress only count tagged slots).
  const dealTagged = deliverableDrafts.some(d => d.platform)
  const addBonusPost = () => {
    const id = deliverableDrafts.reduce((m, d) => Math.max(m, Number(d.id) || 0), 0) + 1
    setDeliverableDrafts(ds => [...ds, { ...blankDeliverable(id, "Bonus post"), postUrl: "" }])
    setDeliverableOpen(id, true)
  }
  const removeBonusPost = (index: number) =>
    setDeliverableDrafts(ds => ds.filter((_, i) => i !== index))
  // Collapsible cards: on open, only the first unposted one is expanded; ones added later start open.
  const [deliverableView] = useState(() => ({
    initialIds: new Set(deliverableDrafts.map(d => d.id)),
    openId: deliverableDrafts.find(d => !(d.postUrl ?? "").trim())?.id,
  }))
  const [deliverableToggles, setDeliverableToggles] = useState<Record<number, boolean>>({})
  const isDeliverableOpen = (id: number) =>
    deliverableToggles[id] ?? (id === deliverableView.openId || !deliverableView.initialIds.has(id))
  const setDeliverableOpen = (id: number, open: boolean) =>
    setDeliverableToggles(t => ({ ...t, [id]: open }))
  // "Edit deal" rebuilds the slots; links typed here but not saved yet stay
  // in theirs (same rule as the server, lib/deal-posts).
  const [editDealOpen, setEditDealOpen] = useState(false)
  const [addAffiliateOpen, setAddAffiliateOpen] = useState(false)
  const [addPaidOpen, setAddPaidOpen] = useState(false)
  const saveDeal = async (deal: DealInput) => {
    const ok = await onDealChange(inf.id, deal)
    if (ok) setDeliverableDrafts(ds => deliverablesForDeal(ds, deal, null))
    return ok
  }
  const updateDeliverableLink = (index: number, url: string) =>
    setDeliverableDrafts(ds => ds.map((d, i) => (i === index ? { ...d, postUrl: url } : d)))
  // Each deliverable is its own post, so it carries its own date and metrics.
  const updateDeliverable = (index: number, patch: Partial<CampaignDeliverable>) =>
    setDeliverableDrafts(ds => ds.map((d, i) => (i === index ? { ...d, ...patch } : d)))
  const metricFromInput = (raw: string): number | null => {
    const digits = raw.replace(/[^\d]/g, "")
    return digits === "" ? null : Number(digits)
  }
  /** Sum of one metric across deliverables; null when none has a value. */
  const deliverableTotal = (key: "likes" | "comments" | "views"): number | null => {
    const values = deliverableDrafts.map(d => d[key]).filter((v): v is number => typeof v === "number")
    return values.length ? values.reduce((a, b) => a + b, 0) : null
  }

  // ── Shopify push flow (self-contained — doesn't depend on the manual
  // Order tab fields above) ──────────────────────────────────────────────────
  // Free product: Seeding or Gifting with no Paid / Affiliate add-on (the old
  // "No Obligation" and "Gifting with Content"), as lib/shopify-create-order.
  const isGifting = Boolean(inf.collab && inf.collab.type !== "ugc" && !inf.collab.paid && !inf.collab.affiliate)
  const savedShippingAddress = savedProductDetails?.shippingAddress || null
  const [shopifyConnected, setShopifyConnected] = useState(false)
  const [shopifyProducts, setShopifyProducts] = useState<any[]>([])
  const [shopifyLoading, setShopifyLoading] = useState(false)
  const [shopifyForm, setShopifyForm] = useState({
    variantId: savedProductDetails?.variantId || "", quantity: "1",
    firstName: savedShippingAddress?.first_name || "", lastName: savedShippingAddress?.last_name || "",
    address1: savedShippingAddress?.address1 || "", address2: savedShippingAddress?.address2 || "",
    city: savedShippingAddress?.city || "", province: savedShippingAddress?.province || "",
    zip: savedShippingAddress?.zip || "", country: savedShippingAddress?.country || "", phone: savedShippingAddress?.phone || "",
  })
  const [shopifySubmitting, setShopifySubmitting] = useState(false)
  const [shopifyError, setShopifyError] = useState("")
  const [shopifyOrders, setShopifyOrders] = useState<ShopifyOrderSummary[]>([])
  // null until known — the Drive reminder only shows once it's known to be off.
  const [driveConnected, setDriveConnected] = useState<boolean | null>(null)
  const [confirmAnotherOrder, setConfirmAnotherOrder] = useState(false)

  useEffect(() => {
    if (!brandId) return
    // Shared cache: the integration state is unchanged between visits, so this
    // no longer re-requests on every mount of the tracker.
    fetchCached<any>(`/api/settings/integrations?brandId=${brandId}`, async () => {
      const r = await fetch(`/api/settings/integrations?brandId=${brandId}`)
      if (!r.ok) throw new Error(`Failed to load integrations (${r.status})`)
      return r.json()
    })
      // `ready`, not `connected`: the row's boolean can be true while the stored
      // config has no credentials, and every Shopify request then fails. Gating
      // on `ready` is what stops the products request from being made at all in
      // that state, instead of firing it and taking a 400/500 back. Falls back
      // to `connected` for an older response shape without the field.
      .then(json => {
        const shopify = json?.integrations?.shopify
        setShopifyConnected(!!(shopify?.ready ?? shopify?.connected))
        setDriveConnected(!!json?.integrations?.gdrive?.connected)
      })
      .catch(() => {})
  }, [brandId])

  useEffect(() => {
    if (!brandId || !inf.id) return
    fetch(`/api/brand/${brandId}/pipeline/${inf.id}/shopify-order`)
      .then(r => r.ok ? r.json() : null)
      .then(json => {
        const orders: ShopifyOrderSummary[] = json?.orders ?? []
        if (orders.length === 0) return
        setShopifyOrders(orders)
        // Only into an empty list.
        const summaries = orders.map(o => o.productSummary).filter((s): s is string => !!s)
        if (summaries.length > 0) {
          setOrderData(d => d.products.some(p => p.name.trim()) ? d : { ...d, products: summaries.map(name => ({ name, qty: "1", unitCost: "" })) })
        }
      })
      .catch(() => {})
  }, [brandId, inf.id])

  useEffect(() => {
    if (!shopifyConnected || !brandId) return
    setShopifyLoading(true)
    fetchCached<any>(`/api/brand/${brandId}/integrations/shopify/products`, async () => {
      const r = await fetch(`/api/brand/${brandId}/integrations/shopify/products`)
      if (!r.ok) throw new Error(`Failed to load products (${r.status})`)
      return r.json()
    })
      .then(json => setShopifyProducts(json?.products || []))
      .catch(() => {})
      .finally(() => setShopifyLoading(false))
  }, [shopifyConnected, brandId])

  const shopifyVariants = shopifyProducts.flatMap((p: any) =>
    (p.variants || []).map((v: any) => ({ ...v, productTitle: p.title as string }))
  )
  const selectedShopifyVariant = shopifyVariants.find((v: any) => String(v.id) === shopifyForm.variantId)
  const shopifyQuantity = parseInt(shopifyForm.quantity, 10) || 1
  const shopifyAddressComplete = !!(shopifyForm.address1 && shopifyForm.city && shopifyForm.zip && shopifyForm.country)

  const handleCreateShopifyOrder = async () => {
    if (!brandId || !shopifyForm.variantId || !shopifyAddressComplete) return
    setShopifySubmitting(true)
    setShopifyError("")
    const productName = selectedShopifyVariant
      ? `${selectedShopifyVariant.productTitle}${selectedShopifyVariant.title && selectedShopifyVariant.title !== "Default Title" ? ` — ${selectedShopifyVariant.title}` : ""}`
      : undefined
    try {
      const res = await fetch(`/api/brand/${brandId}/pipeline/${inf.id}/shopify-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          variantId: shopifyForm.variantId,
          quantity: shopifyQuantity,
          productName,
          another: shopifyOrders.length > 0,
          shippingAddress: {
            first_name: shopifyForm.firstName || undefined,
            last_name: shopifyForm.lastName || undefined,
            address1: shopifyForm.address1,
            address2: shopifyForm.address2 || undefined,
            city: shopifyForm.city,
            province: shopifyForm.province || undefined,
            zip: shopifyForm.zip,
            country: shopifyForm.country,
            phone: shopifyForm.phone || undefined,
          },
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || "Failed to create order")
      setShopifyOrders(o => [...o, json])
      setConfirmAnotherOrder(false)
      // Already saved by the server.
      setOrderData(d => ({
        ...d,
        products: [...d.products.filter(p => p.name.trim() || p.unitCost.trim()), { name: productName || "Shopify product", qty: String(shopifyQuantity), unitCost: json.unitCost != null ? String(json.unitCost) : "" }],
      }))
      showToast(json.unitCost != null ? "Shopify order created" : "Shopify order created — add its cost under Product Details")
    } catch (e: any) {
      setShopifyError(e?.message || "Failed to create order")
    } finally {
      setShopifySubmitting(false)
    }
  }

  const handleStageChange = async (newStage: StageView) => {
    const ok = await onStageSelect(inf.id, newStage)
    if (ok) showToast(`Moved to ${newStage}`)
  }
  const handleSavePost = async () => {
    setSavingPost(true)
    // With deliverables, the row-level Post URL mirrors the first deliverable
    // link, so the existing Posted evidence check and post detection keep
    // reading the same column they always have.
    const trimmedUrl = hasDeliverables
      ? (deliverableDrafts.map(d => (d.postUrl ?? "").trim()).find(Boolean) ?? "")
      : postData.postUrl.trim()
    // Sent whenever the row has (or had) deliverables, so a count change is saved.
    const sendDeliverables = hasDeliverables || getDeliverables(inf.paidCollabData).length > 0
    // The Script/Content dropdowns are a rollup over every deliverable; only a
    // value the user actually changed is applied, so per-deliverable review
    // states set in the Paid collab editor are not flattened by an untouched field.
    const scriptChanged = Boolean(postData.scriptStatus) && postData.scriptStatus !== (inf.scriptStatus || "")
    const contentChanged = Boolean(postData.contentStatus) && postData.contentStatus !== (inf.contentStatus || "")
    // Save moves this influencer straight to Posted once there's evidence of a
    // published post — the same requirement handleMove's manual Stage move
    // enforces (hasPostEvidence), and still re-checked by the server's own
    // "Posted needs proof of a post" guard either way. Already-Posted rows are
    // left alone: the server's "Posted is terminal" guard would 409 a redundant
    // closedStatus:"Posted" anyway, so it's simply not sent.
    // Links stored before this save — a link not in here is new.
    const previousLinks = new Set(
      [inf.postUrl ?? "", ...getDeliverables(inf.paidCollabData).map(d => d.postUrl ?? "")]
        .map(l => l.trim()).filter(Boolean)
    )
    const ugcSaved = isUgcOnly(inf.campaignType) && (hasDeliverables
      ? deliverableDrafts.some(d => Boolean((d.driveLink ?? "").trim()))
      : Boolean(postData.driveLink.trim()))
    const markPosted = inf.closedStatus !== "Posted" &&
      (Boolean(trimmedUrl) || ugcSaved || (hasDeliverables ? hasDetectedPost(inf) : hasPostEvidence(inf)))
    // With deliverables, the row-level metrics are the SUM of every
    // deliverable's own post, and the row's Posted At is the earliest one —
    // so the board, Analytics and Stats keep reading the same columns.
    const totalOr = (key: "likes" | "comments" | "views", fallback: string) => {
      const t = hasDeliverables ? deliverableTotal(key) : null
      return t === null ? fallback : String(t)
    }
    const earliestPostDate = deliverableDrafts
      .map(d => (d.postDate ?? "").slice(0, 10)).filter(Boolean).sort()[0]
    const res = await onPostDetailsChange(
      inf.id,
      {
        postUrl: hasDeliverables ? trimmedUrl : postData.postUrl,
        postedAt: hasDeliverables && earliestPostDate ? earliestPostDate : postData.postedAt,
        likes: totalOr("likes", postData.likes),
        comments: totalOr("comments", postData.comments),
        views: totalOr("views", postData.views),
        internalRating: postData.internalRating,
        // Usage rights are set in the profile header (INS-039), not here.
        ...(!hasDeliverables ? { driveLink: postData.driveLink } : {}),
        ...(sendDeliverables
          ? {
              paidCollabData: {
                ...(inf.paidCollabData ?? {}),
                deliverables: deliverableDrafts
                  .filter(d => !isBonusPost(d, dealTagged) || (d.postUrl ?? "").trim() || (d.driveLink ?? "").trim())
                  .map(d => ({
                  ...d,
                  postUrl: (d.postUrl ?? "").trim(),
                  driveLink: (d.driveLink ?? "").trim(),
                  // Only a post's own override; otherwise the deal's answer applies.
                  usageRights: d.usageRights || undefined,
                  ...(scriptChanged ? { scriptStatus: postData.scriptStatus } : {}),
                  ...(contentChanged ? { contentStatus: postData.contentStatus } : {}),
                })),
              } as PaidCollabData,
            }
          : { scriptStatus: postData.scriptStatus, contentStatus: postData.contentStatus }),
      },
      { markPosted }
    )
    setSavingPost(false)
    if (res.ok) {
      setPostUrlOrigin("stored")
      showToast(markPosted ? "Post details saved — moved to Posted" : "Post details saved")
      // A new post link was saved: pull its Likes, Comments and Views
      // automatically. Only on a NEW link, so re-saving hand-typed metrics
      // against an existing link does not overwrite them.
      const savedLinks = hasDeliverables
        ? deliverableDrafts.map(d => (d.postUrl ?? "").trim())
        : [postData.postUrl.trim()]
      if (savedLinks.some(l => l && !previousLinks.has(l))) {
        setFetchingMetrics(true)
        const m = await onRefreshMetrics(inf.id)
        setFetchingMetrics(false)
        if (m.ok) {
          setPostData(d => ({
            ...d,
            ...(m.likes    != null && { likes:    String(m.likes) }),
            ...(m.comments != null && { comments: String(m.comments) }),
            ...(m.views    != null && { views:    String(m.views) }),
          }))
          // Each deliverable gets the numbers of its own post.
          if (m.deliverables?.length) {
            const byIndex = new Map(m.deliverables.map(x => [x.index, x]))
            setDeliverableDrafts(ds => ds.map((d, i) => {
              const x = byIndex.get(i)
              return x ? {
                ...d,
                ...(x.likes    != null && { likes:    x.likes }),
                ...(x.comments != null && { comments: x.comments }),
                ...(x.views    != null && { views:    x.views }),
              } : d
            }))
          }
          showToast("Likes, comments and views updated from the post")
        }
      }
    } else if (res.terminal) {
      showToast("This influencer has already Posted.", "error")
    } else {
      showToast(res.error || "Failed to save post details", "error")
    }
  }
  const handleSaveOrder = async () => {
    const products = fromFormProducts(orderData.products)
    if (!products) { showToast("Quantity and cost must be positive numbers", "error"); return }
    setSavingOrder(true)
    const ok = await onOrderDetailsChange(inf.id, {
      products,
      trackingNumber: orderData.trackingNumber,
      shippedAt: orderData.shippedAt,
      deliveredAt: orderData.deliveredAt,
      currency: orderData.currency,
    })
    setSavingOrder(false)
    showToast(ok ? "Order details saved" : "Failed to save order details")
  }
  const handleSaveNotes = async () => {
    setSavingNotes(true)
    const ok = await onOrderDetailsChange(inf.id, { notes: notesValue })
    if (ok) setSavedNotes(notesValue)
    setSavingNotes(false)
    showToast(ok ? "Notes updated" : "Failed to update notes")
  }

  // ── Automatic Post Detection → Post URL ───────────────────────────────────
  // When detection has found a post, offer that URL to the field. It fills an
  // EMPTY field only: a URL already stored on the record, or one the user is in
  // the middle of typing, is never overwritten. The value is put into the form,
  // not written to the database — saving stays on the existing Save button, so
  // the manual flow is untouched.
  //
  // The current value is read through a ref rather than from `postData`, so the
  // callback identity stays stable — it is a dependency of the detection card's
  // notify effect, and a new function every keystroke would re-run it.
  /**
   * Take a detected post into the Post form.
   *
   * One set of fields for both routes: a detected post fills the SAME Post URL,
   * Posted At, Likes, Comments and Views inputs a user types into, and the
   * same Save button persists them. There is no separate manual-vs-automatic
   * form.
   *
   * A manual URL still wins — the early return is unchanged. Only fields the
   * provider actually returned are written; a missing metric leaves whatever is
   * already in the form rather than being zeroed, and nothing is invented.
   */
  const handleDetectedPost = useCallback((post: DetectedPost) => {
    // With deliverables, a detected post fills the first deliverable that has
    // no link yet — never one already holding this same post — and only the
    // first deliverable's post fills the metrics, as the single field did.
    const ds = deliverableDraftsRef.current
    if (ds.length > 0) {
      if (ds.some(d => (d.postUrl ?? "").trim() === post.postUrl)) return
      const idx = ds.findIndex(d => !(d.postUrl ?? "").trim())
      if (idx === -1) return
      setDeliverableDrafts(prev => prev.map((d, i) => (i === idx ? {
        ...d,
        postUrl: post.postUrl,
        // The detected post's own date and numbers, so the deliverable is complete.
        ...(post.publishedAt ? { postDate: post.publishedAt.slice(0, 10) } : {}),
        ...(post.likeCount    != null ? { likes:    post.likeCount } : {}),
        ...(post.commentCount != null ? { comments: post.commentCount } : {}),
        ...(post.viewCount    != null ? { views:    post.viewCount } : {}),
      } : d)))
      setPostUrlOrigin("detected")
      if (idx > 0) return
    } else if (postUrlValueRef.current.trim()) return
    setPostData(d => ({
      ...d,
      postUrl: post.postUrl,
      // The date input wants YYYY-MM-DD, as buildPostData does for stored dates.
      ...(post.publishedAt ? { postedAt: post.publishedAt.slice(0, 10) } : {}),
      ...(post.likeCount    != null ? { likes:    String(post.likeCount) } : {}),
      ...(post.commentCount != null ? { comments: String(post.commentCount) } : {}),
      ...(post.viewCount    != null ? { views:    String(post.viewCount) } : {}),
    }))
    setPostUrlOrigin("detected")
  }, [])

  // Drop a detected post (or any dragged link) onto the field. Reuses the
  // reader that owns the drag payload format, so the two stay in step.
  const handleUrlDrop = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault()
    setUrlDropActive(false)
    const url = readDroppedPostUrl(e.dataTransfer)
    if (!url) {
      showToast("That drop contained no post link")
      return
    }
    setPostData(d => ({ ...d, postUrl: url }))
    setPostUrlOrigin("dropped")
    postUrlRef.current?.focus()
  }

  return (
    <>
      <ConfirmationDialog
        isOpen={removeRights !== null}
        onClose={() => setRemoveRights(null)}
        onConfirm={() => {
          const r = removeRights
          setRemoveRights(null)
          if (!r) return
          if (r.scope === "deal") void onUsageRightsChange(inf.id, { usageRights: "not_granted" })
          else updateDeliverable(r.index, { usageRights: "not_granted" })
        }}
        title={REMOVE_RIGHTS_TITLE}
        message={removeRightsMessage(inf.influencer || "This creator", removeRights?.scope ?? "deal") + (removeRights?.scope === "post" ? " Takes effect when you save." : "")}
        confirmText="Remove usage rights"
        variant="danger"
      />

      {showEmailModal && (
        <EmailModal
          partnerName={inf.influencer}
          handle={inf.handle}
          platform={inf.platform}
          brandId={brandId}
          defaultTo={inf.email || ""}
          onClose={() => setShowEmailModal(false)}
        />
      )}

      <DrawerShell onClose={onClose}>
        <DrawerHeader
          name={inf.influencer}
          handle={inf.handle}
          platform={inf.platform}
          avatarUrl={inf.profileImageUrl}
          onSendEmail={() => setShowEmailModal(true)}
          onNotify={(msg, type) => showToast(msg, type)}
          controls={<>
            <DrawerControl label="Stage">
              <select
                className="ssel"
                value={stageView(inf)}
                onChange={(e) => handleStageChange(e.target.value as StageView)}
                disabled={!canApproveInfluencers}
                title={!canApproveInfluencers ? "Only Owners and Managers can update post status" : undefined}
                style={{
                  borderColor: inf.closedStatus === "No post" ? "#fca5a5" : inf.closedStatus === "Issues" ? "#d8b4fe" : undefined,
                  background:  inf.closedStatus === "No post" ? "#fef2f2" : inf.closedStatus === "Issues" ? "#faf5ff" : undefined,
                  color:       inf.closedStatus === "No post" ? "#dc2626" : inf.closedStatus === "Issues" ? "#7e22ce" : undefined,
                  opacity:     canApproveInfluencers ? undefined : 0.5,
                  cursor:      canApproveInfluencers ? undefined : "not-allowed",
                }}
              >
                {STAGE_OPTIONS.map((s) => (
                  <option key={s} value={s} style={
                    s === "No post" ? { color: "#dc2626", fontWeight: 600 }
                    : s === "Issues" ? { color: "#7e22ce", fontWeight: 600 }
                    : undefined
                  }>
                    {stageViewLabel(s)}
                  </option>
                ))}
              </select>
            </DrawerControl>
            {/* Usage rights (INS-039): changeable any time; UGC is always Yes,
                Seeding isn't asked. Saved straight away and logged in History. */}
            {inf.collab?.type !== "seeding" && (
            <DrawerControl label="Usage rights">
              <select
                className="csel"
                value={inf.usageRights === "granted" || inf.usageRights === "not_granted" ? inf.usageRights : ""}
                onChange={(e) => {
                  const v = e.target.value
                  if (v === "not_granted" && inf.usageRights === "granted") setRemoveRights({ scope: "deal" })
                  else if (v === "granted" || v === "not_granted") void onUsageRightsChange(inf.id, { usageRights: v })
                }}
                disabled={!canApproveInfluencers || usageRightsLocked(inf.collab?.type)}
                title={usageRightsLocked(inf.collab?.type) ? "Always included with UGC" : !canApproveInfluencers ? "Only Owners and Managers can change usage rights" : USAGE_RIGHTS_LINE}
                style={{ opacity: canApproveInfluencers ? undefined : 0.5 }}
              >
                {inf.usageRights !== "granted" && inf.usageRights !== "not_granted" && (
                  <option value="" disabled>{usageRightsLabel(inf.usageRights)}: answer Yes or No</option>
                )}
                <option value="granted" title={USAGE_RIGHTS_YES_TIP}>Yes, with usage rights</option>
                <option value="not_granted" title={USAGE_RIGHTS_NO_TIP}>No usage rights</option>
              </select>
            </DrawerControl>
            )}
            {/* For how long? (INS-040), only with Yes. */}
            {inf.usageRights === "granted" && (
            <DrawerControl label="For how long?">
              <select
                className="csel"
                value={inf.usageRightsPeriod ?? ""}
                onChange={(e) => void onUsageRightsChange(inf.id, { usageRightsPeriod: e.target.value })}
                disabled={!canApproveInfluencers}
                title="Counted from the post or content-received date. The team is alerted 7 days before it ends."
                style={{ opacity: canApproveInfluencers ? undefined : 0.5 }}
              >
                {USAGE_RIGHTS_PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </DrawerControl>
            )}
            <DrawerControl label="Collaboration Type">
              {/* Set once on the Pipeline's Deal Agreed pop-up (INS-038). */}
              <div
                className="csel"
                style={{ display: "flex", alignItems: "center", cursor: "default" }}
                title="Set on the Deal Agreed pop-up from what was agreed. The type doesn't change later."
              >
                {collabLabel(inf.collab)}
              </div>
              {inf.collab && inf.collab.type !== "seeding" && !inf.collab.paid && (
                <button
                  type="button"
                  className="csel"
                  style={{ marginTop: 4, cursor: canApproveInfluencers ? "pointer" : "not-allowed", opacity: canApproveInfluencers ? 1 : 0.5 }}
                  disabled={!canApproveInfluencers}
                  title={canApproveInfluencers ? "Add a flat fee on top, e.g. the brand pays for usage rights" : "Only Owners and Managers can add Paid"}
                  onClick={() => setAddPaidOpen(true)}
                >
                  + Add Paid
                </button>
              )}
              {inf.collab && inf.collab.type !== "seeding" && !inf.collab.affiliate && (
                <button
                  type="button"
                  className="csel"
                  style={{ marginTop: 4, cursor: canApproveInfluencers ? "pointer" : "not-allowed", opacity: canApproveInfluencers ? 1 : 0.5 }}
                  disabled={!canApproveInfluencers}
                  title={canApproveInfluencers ? "Add a commission on each sale" : "Only Owners and Managers can add Affiliate"}
                  onClick={() => setAddAffiliateOpen(true)}
                >
                  + Add Affiliate
                </button>
              )}
            </DrawerControl>
          </>}
          notice={<>
            {inf.closedStatus === "No post" && (
            <div style={{ marginTop: 8, display: "inline-flex", alignItems: "center", gap: 8, fontSize: 11, color: "#4b5563", fontWeight: 500 }}>
              <NoPostBadge inf={inf} />
              <span>{inf.noPostLostAt ? LOST_TOOLTIP : LATE_TOOLTIP}</span>
            </div>
            )}
            {rightsTimeline && <UsageRightsNotice t={rightsTimeline} />}
            {inf.collab?.affiliate && (
              <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 11, color: "#4b5563" }}>
                <AffiliateMissingBadge inf={inf} />
                {inf.collab.affiliateSetup && <span>Affiliate: {affiliateSetupSummary(inf.collab.affiliateSetup)}</span>}
              </div>
            )}
            {inf.collab?.ads && (
              <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 11, color: "#4b5563" }}>
                <AdCodeBadge inf={inf} />
                {adsOnlyWhilePermission(inf) && (
                  <span title={ADS_ONLY_TIP} style={{ fontWeight: 600, color: "#7a5300", background: "#FEF6E4", border: "1px solid #F4B740", borderRadius: 8, padding: "2px 8px" }}>
                    {ADS_ONLY_NOTE}: usage rights are No, nothing is saved to Drive.
                  </span>
                )}
                {adsSummary(inf.collab.ads) && <span>Ads: {adsSummary(inf.collab.ads)}</span>}
                {Object.values(inf.collab.ads).includes("trybe") && <span title={TRYBE_NOTE}>· Trybe: nothing owed in Instroom</span>}
              </div>
            )}
          </>}
        />

        <DrawerTabs
          tabs={PROFILE_TAB_ORDER.map((id) => ({ id, label: PROFILE_TABS[id], hidden: id === 4 && !showPaidCollabTab }))}
          active={profileTab}
          onSelect={setProfileTab}
        />

        <DrawerBody>

          {/* ════ BASIC TAB ════ */}
          {profileTab === 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <LastEditedBy brandId={brandId} biId={inf.id} />
              <div className="sr4">
                <div className="sbox"><div className="slb">Followers</div><div className="svl">{inf.followers}</div></div>
                <div className="sbox"><div className="slb">Eng Rate</div><div className="svl" style={{ color: "#2c8ec4" }}>{inf.engagementRate || "—"}</div></div>
                <div className="sbox" title="Flat fee + commission per sale"><div className="slb">Rate</div><div className="svl" style={{ color: "#1fae5b" }}>{dealRateText(inf)}</div></div>
                <div className="sbox"><div className="slb">Rating</div><div className="svl">{inf.internalRating ? `${inf.internalRating}/5` : "—"}</div></div>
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
                <div className="frow"><div className="flbl">Location</div><div className="fval">{inf.location || "—"}</div></div>
                <div className="frow"><div className="flbl">Niche</div><div className="fval">{inf.niche || "—"}</div></div>
                <div className="frow"><div className="flbl">Platform</div><div className="fval">{inf.platform || "—"}</div></div>
                <div className="frow"><div className="flbl">Email</div><div className="fval">{inf.email || "—"}</div></div>
                <div className="frow"><div className="flbl">Order Status</div><div className="fval">{inf.orderStatus || "—"}</div></div>
                {/* No Stage / Contact Status boxes: the Stage dropdown in the header is the only stage. */}
                <div className="frow"><div className="flbl">Campaign</div><div className="fval">{inf.campaignName || "—"}</div></div>
              </div>
              {/* Same sticky action bar as the Influencer List profile — stays in
                  view at the bottom of the drawer while the tab scrolls. */}
              <DrawerActionBar>
                <button className="btn-secondary" onClick={() => setNotesValue(savedNotes)} disabled={savingNotes || notesValue === savedNotes}
                  style={{ opacity: notesValue === savedNotes ? 0.5 : 1 }}>Cancel</button>
                <button className="btn-primary" onClick={handleSaveNotes} disabled={savingNotes || notesValue === savedNotes}
                  style={{ opacity: savingNotes || notesValue === savedNotes ? 0.6 : 1 }}>
                  {savingNotes ? "Saving…" : "Save Changes"}
                </button>
              </DrawerActionBar>
            </div>
          )}

          {/* ════ ORDER TAB ════ */}
          {profileTab === 1 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="pfg">
                <div className="pfl">Order Status</div>
                <select
                  className="pfi"
                  value={STAGE_TO_ORDER_STATUS[inf.closedStatus] || ""}
                  onChange={e => {
                    const stage = ORDER_STATUS_TO_STAGE[e.target.value]
                    if (stage) handleStageChange(stage)
                  }}
                >
                  <option value="">Select...</option><option value="pending">Pending</option><option value="shipped">Shipped</option><option value="delivered">Delivered</option>
                </select>
              </div>
              <div className="pfg">
                <div style={{ display: "flex", gap: 6 }}>
                  <div className="pfl" style={{ flex: 1 }}>Product Details</div>
                  <div className="pfl" style={{ width: 52 }}>Qty</div>
                  <div className="pfl" style={{ width: 84 }}>Unit cost ($)</div>
                  {orderData.products.length > 1 && <div style={{ width: 14 }} />}
                </div>
                {orderData.products.map((product, i, list) => {
                  const setProduct = (patch: Partial<FormProduct>) =>
                    setOrderData(d => ({ ...d, products: d.products.map((x, j) => j === i ? { ...x, ...patch } : x) }))
                  return (
                    <div key={i} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <input className="pfi" style={{ flex: 1 }} value={product.name} placeholder={`Product ${i + 1}`} onChange={e => setProduct({ name: e.target.value })} />
                      <input className="pfi" style={{ width: 52 }} inputMode="numeric" value={product.qty} placeholder="1" aria-label="Quantity" onChange={e => setProduct({ qty: e.target.value })} />
                      <input className="pfi" style={{ width: 84 }} inputMode="decimal" value={product.unitCost} placeholder="0.00" aria-label="Unit cost" onChange={e => setProduct({ unitCost: e.target.value })} />
                      {list.length > 1 && (
                        <button type="button" aria-label="Remove product" className="text-gray-400 hover:text-red-500 transition"
                          onClick={() => setOrderData(d => ({ ...d, products: d.products.filter((_, j) => j !== i) }))}>
                          <IconX size={14} />
                        </button>
                      )}
                    </div>
                  )
                })}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <button type="button" className="text-xs font-medium text-[#0F6B3E] hover:text-[#1FAE5B] transition"
                    onClick={() => setOrderData(d => ({ ...d, products: [...d.products, { name: "", qty: "1", unitCost: "" }] }))}>
                    + Add product
                  </button>
                  <span style={{ fontSize: 11, color: "#6b7280" }} title="Counted as product COGS in Stats">
                    Product cost: <strong style={{ color: "#111827" }}>${productCostOf(fromFormProducts(orderData.products, true) ?? []).toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong>
                  </span>
                </div>
              </div>
              <div className="pfg"><div className="pfl">Tracking Number</div><input className="pfi" value={orderData.trackingNumber} onChange={e => setOrderData(d => ({ ...d, trackingNumber: e.target.value }))} placeholder="Tracking Number" /></div>
              <div className="pfr">
                <div className="pfg"><div className="pfl">Shipped At</div><input type="date" className="pfi" value={orderData.shippedAt} onChange={e => setOrderData(d => ({ ...d, shippedAt: e.target.value }))} /></div>
                <div className="pfg"><div className="pfl">Delivered At</div><input type="date" className="pfi" value={orderData.deliveredAt} onChange={e => setOrderData(d => ({ ...d, deliveredAt: e.target.value }))} /></div>
              </div>

              {/* ── Shopify order creation — self-contained, own submit path ── */}
              <div style={{ borderTop: "1px solid #eee", marginTop: 4, paddingTop: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#111", marginBottom: 8 }}>🛍 Shopify</div>
                {!shopifyConnected ? (
                  <div style={{ fontSize: 12, color: "#667085", background: "#f9fafb", border: "1px solid #eee", borderRadius: 8, padding: "10px 12px" }}>
                    Connect Shopify in <a href="/dashboard/settings/integrations" style={{ color: "#1fae5b", fontWeight: 600 }}>Settings → Integrations</a> to create real orders from here.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div className="pfg">
                      <div className="pfl">Product</div>
                      <select className="pfi" value={shopifyForm.variantId} onChange={e => setShopifyForm(f => ({ ...f, variantId: e.target.value }))} disabled={shopifyLoading}>
                        <option value="">{shopifyLoading ? "Loading products…" : "Select a product…"}</option>
                        {shopifyVariants.map((v: any) => (
                          <option key={v.id} value={v.id}>
                            {v.productTitle}{v.title && v.title !== "Default Title" ? ` — ${v.title}` : ""} (${v.price})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="pfg"><div className="pfl">Quantity</div><input type="number" min={1} className="pfi" value={shopifyForm.quantity} onChange={e => setShopifyForm(f => ({ ...f, quantity: e.target.value }))} /></div>
                    <div className="pfr">
                      <div className="pfg"><div className="pfl">First Name</div><input className="pfi" value={shopifyForm.firstName} onChange={e => setShopifyForm(f => ({ ...f, firstName: e.target.value }))} /></div>
                      <div className="pfg"><div className="pfl">Last Name</div><input className="pfi" value={shopifyForm.lastName} onChange={e => setShopifyForm(f => ({ ...f, lastName: e.target.value }))} /></div>
                    </div>
                    <div className="pfg"><div className="pfl">Address</div><input className="pfi" value={shopifyForm.address1} onChange={e => setShopifyForm(f => ({ ...f, address1: e.target.value }))} placeholder="Address line 1" /></div>
                    <div className="pfg"><input className="pfi" value={shopifyForm.address2} onChange={e => setShopifyForm(f => ({ ...f, address2: e.target.value }))} placeholder="Address line 2 (optional)" /></div>
                    <div className="pfr">
                      <div className="pfg"><div className="pfl">City</div><input className="pfi" value={shopifyForm.city} onChange={e => setShopifyForm(f => ({ ...f, city: e.target.value }))} /></div>
                      <div className="pfg"><div className="pfl">Province/State</div><input className="pfi" value={shopifyForm.province} onChange={e => setShopifyForm(f => ({ ...f, province: e.target.value }))} /></div>
                    </div>
                    <div className="pfr">
                      <div className="pfg"><div className="pfl">ZIP/Postal</div><input className="pfi" value={shopifyForm.zip} onChange={e => setShopifyForm(f => ({ ...f, zip: e.target.value }))} /></div>
                      <div className="pfg"><div className="pfl">Country</div><input className="pfi" value={shopifyForm.country} onChange={e => setShopifyForm(f => ({ ...f, country: e.target.value }))} placeholder="US" /></div>
                    </div>
                    <div className="pfg"><div className="pfl">Phone (optional)</div><input className="pfi" value={shopifyForm.phone} onChange={e => setShopifyForm(f => ({ ...f, phone: e.target.value }))} /></div>

                    {selectedShopifyVariant && (
                      <div style={{ background: "#f9fafb", border: "1px solid #eee", borderRadius: 8, padding: "10px 12px", fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                          <span>Product price</span><span>${(parseFloat(selectedShopifyVariant.price) * shopifyQuantity).toFixed(2)}</span>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", color: "#667085" }}>
                          <span>Discount</span>
                          <span>{isGifting ? "Free — gifting" : "Applied automatically if a discount code is assigned"}</span>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, borderTop: "1px solid #eee", paddingTop: 4 }}>
                          <span>Total</span><span>{isGifting ? "$0.00" : "Calculated by Shopify"}</span>
                        </div>
                      </div>
                    )}

                    {shopifyError && <div style={{ fontSize: 12, color: "#dc2626" }}>{shopifyError}</div>}

                    {shopifyOrders.map(o => (
                      <div key={o.shopifyOrderId} style={{ background: "#f0faf5", border: "1px solid #bbf7d0", borderRadius: 8, padding: "10px 12px", fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
                        <div style={{ fontWeight: 700, color: "#166534" }}>Order {o.orderNumber} created</div>
                        <div>
                          Total: {o.priceBreakdown?.total ? `$${Number(o.priceBreakdown.total).toFixed(2)}` : "—"}
                          {o.priceBreakdown?.discountCode ? ` (code: ${o.priceBreakdown.discountCode})` : ""}
                        </div>
                        {o.adminUrl && <a href={o.adminUrl} target="_blank" rel="noreferrer" style={{ color: "#1fae5b", fontWeight: 600 }}>View in Shopify admin →</a>}
                      </div>
                    ))}

                    {confirmAnotherOrder ? (
                      <div style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, padding: "10px 12px", fontSize: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                        <div>This influencer already has {shopifyOrders.length === 1 ? "an order" : `${shopifyOrders.length} orders`}. Create another, separate order?</div>
                        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                          <button className="btn-secondary" onClick={() => setConfirmAnotherOrder(false)} disabled={shopifySubmitting}>Cancel</button>
                          <button className="btn-primary" onClick={handleCreateShopifyOrder} disabled={shopifySubmitting} style={{ opacity: shopifySubmitting ? 0.6 : 1 }}>
                            {shopifySubmitting ? "Creating…" : "Yes, create order"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        className={shopifyOrders.length > 0 ? "btn-secondary" : "btn-primary"}
                        disabled={!canApproveInfluencers || !shopifyForm.variantId || !shopifyAddressComplete || shopifySubmitting}
                        title={!canApproveInfluencers ? "Only Owners and Managers can create Shopify orders" : undefined}
                        onClick={shopifyOrders.length > 0 ? () => setConfirmAnotherOrder(true) : handleCreateShopifyOrder}
                        style={{ alignSelf: "flex-end", opacity: shopifySubmitting || !canApproveInfluencers ? 0.6 : 1 }}
                      >
                        {shopifySubmitting ? "Creating…" : shopifyOrders.length > 0 ? "Create another order" : "Create Order in Shopify"}
                      </button>
                    )}
                  </div>
                )}
              </div>

              <DrawerActionBar>
                <button className="btn-secondary" onClick={() => setOrderData(buildOrderData())} disabled={savingOrder}>Cancel</button>
                <button className="btn-primary" onClick={handleSaveOrder} disabled={savingOrder} style={{ opacity: savingOrder ? 0.6 : 1 }}>
                  {savingOrder ? "Saving…" : "Save Changes"}
                </button>
              </DrawerActionBar>
            </div>
          )}

          {/* ════ POST TAB ════ */}
          {profileTab === 2 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {/* Gated on the stage, not just hidden: rendering the card is what
                  mounts it and fires its GET, so an influencer who cannot have
                  posted yet costs no request and no API allowance. */}
              {brandId && (canDetectPost(inf.closedStatus) || (inf.closedStatus === "No post" && (inf.stage ?? 0) >= 6)) && (
                <AutoPostDetectionCard
                  brandId={brandId}
                  biId={inf.id}
                  subscriptionStatus={subscriptionStatus}
                  onDetectedPost={handleDetectedPost}
                />
              )}
              {/* UGC: the creator's upload link and what has arrived (INS-049).
                  Shown at any stage: content can come before or after delivery. */}
              {isUgcOnly(inf.campaignType) && brandId && (
                <ContentReceivedPanel brandId={brandId} brandInfluencerId={inf.id} canEdit={canApproveInfluencers} onChanged={onContentChanged} />
              )}
              {/* Before Delivered there is no post to describe, so the fields are
                  not offered — an empty Post URL / Posted At / Likes form on an
                  order that has not arrived invites entering data for a post
                  that cannot exist. Nothing is created or defaulted either way;
                  this only changes what is shown. A row that already HAS post
                  data keeps its fields at any stage so that data stays
                  correctable — see canTrackPost. */}
              {!canTrackPost(inf) && (
                <div className="pfg">
                  <div className="pfl">Post details</div>
                  <div style={{ fontSize: 12, color: "#888", lineHeight: 1.5 }}>
                    Available once this influencer is marked <strong>Delivered</strong>.
                    {" "}Post details and Automatic Post Detection start there, because
                    the product has to arrive before there can be a post to find.
                  </div>
                </div>
              )}

              {canTrackPost(inf) && (
                <>
              {inf.collab?.ads && adsNeedCode(inf.collab.ads) && (
                <AdCodesPanel
                  key={JSON.stringify(inf.adCodes ?? [])}
                  ads={inf.collab.ads}
                  codes={inf.adCodes ?? []}
                  canEdit={canApproveInfluencers}
                  onSave={(next) => onAdCodesChange(inf.id, next)}
                />
              )}
              {/* Posts owed, set on the deal (INS-036). The count changes only
                  through Edit deal; each slot below takes one post link. */}
              <div className="pfg">
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ flex: 1, minWidth: 0 }}><PostsProgress inf={inf} /></div>
                  <button
                    type="button"
                    className="pfi"
                    style={{ width: "auto", padding: "4px 10px", cursor: canApproveInfluencers ? "pointer" : "not-allowed", opacity: canApproveInfluencers ? 1 : 0.5, whiteSpace: "nowrap" }}
                    disabled={!canApproveInfluencers}
                    title={canApproveInfluencers ? "Change the platforms and posts required" : "Only Owners and Managers can edit the deal"}
                    onClick={() => setEditDealOpen(true)}
                  >
                    Edit deal
                  </button>
                </div>
                {deliverableDrafts.map((d, i) => {
                  const link = (d.postUrl ?? "").trim()
                  const isWebLink = /^https?:\/\//i.test(link)
                  const open = isDeliverableOpen(d.id)
                  const summary = link
                    ? [d.adOnly ? "✓ Posted (ad-only)" : "✓ Posted",
                        d.postDate ? new Date(d.postDate.slice(0, 10)).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : null,
                        d.views != null ? `${d.views.toLocaleString()} views` : null,
                      ].filter(Boolean).join(" · ")
                    : "Not posted yet"
                  const saved = Boolean((d.driveLink ?? "").trim())
                  return (
                    <div
                      key={d.id}
                      style={{ border: "1px solid #f0f0ee", borderRadius: 10, padding: 10, marginTop: 6, background: "#fafaf9" }}
                      onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = "copy" }}
                      onDrop={e => {
                        e.preventDefault()
                        const url = readDroppedPostUrl(e.dataTransfer)
                        if (!url) { showToast("That drop contained no post link"); return }
                        updateDeliverableLink(i, url)
                        setPostUrlOrigin("dropped")
                        setDeliverableOpen(d.id, true)
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setDeliverableOpen(d.id, !open)}
                        aria-expanded={open}
                        style={{ display: "flex", alignItems: "center", gap: 6, width: "100%", background: "none", border: 0, padding: 0, cursor: "pointer", textAlign: "left", marginBottom: open ? 6 : 0 }}
                      >
                        <IconChevronDown size={14} style={{ color: "#6b7280", flexShrink: 0, transform: open ? "none" : "rotate(-90deg)", transition: "transform .15s" }} />
                        {isBonusPost(d, dealTagged) ? (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }}>
                            <span style={{ fontSize: 11, fontWeight: 600, color: "#374151" }}>{bonusPostLabel(link)}</span>
                            <span
                              title="A post outside the deal. Counts toward the post rate, not toward posts required."
                              style={{ fontSize: 9, fontWeight: 600, color: "#5b21b6", background: "#ede9fe", border: "1px solid #c4b5fd", borderRadius: 999, padding: "0 6px" }}
                            >Bonus · not required</span>
                          </span>
                        ) : (
                          <span style={{ fontSize: 11, fontWeight: 600, color: "#374151", whiteSpace: "nowrap" }}>{i + 1}. {d.name || `Deliverable ${i + 1}`}</span>
                        )}
                        <span style={{ fontSize: 10, color: link ? "#0F6B3E" : "#9ca3af", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{summary}{saved ? " · Saved" : ""}</span>
                      </button>
                      {open && (<>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <input
                          ref={i === deliverableDrafts.findIndex(x => isDeliverableOpen(x.id)) ? postUrlRef : undefined}
                          className="pfi"
                          value={d.postUrl ?? ""}
                          onChange={e => { updateDeliverableLink(i, e.target.value); setPostUrlOrigin("stored") }}
                          placeholder="Paste the post link, or drag a detected post here"
                        />
                        {isWebLink && (
                          <a href={link} target="_blank" rel="noopener noreferrer" title="Open post" className="text-[#0F6B3E] hover:text-[#1FAE5B]">
                            <IconLink size={14} />
                          </a>
                        )}
                      </div>
                      {inf.collab?.ads && (
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, color: "#4b5563", marginTop: 6, cursor: "pointer" }}
                          title="Ad-only (dark) post: not on the creator's profile, so likes and views aren't fetched. It still counts as posted.">
                          <input type="checkbox" checked={Boolean(d.adOnly)} onChange={e => updateDeliverable(i, { adOnly: e.target.checked || undefined })} className="accent-green-600" />
                          Ad-only post (not public): counts as posted, enter numbers by hand
                        </label>
                      )}
                      <UgcFields
                        driveLink={d.driveLink ?? ""} onDriveLink={v => updateDeliverable(i, { driveLink: v })}
                        rights={effectiveUsageRights(d, inf.usageRights)} onRights={v => { if (v === "not_granted" && effectiveUsageRights(d, inf.usageRights) === "granted") setRemoveRights({ scope: "post", index: i }); else updateDeliverable(i, { usageRights: v }) }}
                        brandId={brandId} driveConnected={driveConnected}
                      />
                      {/* This post's own date and metrics — each deliverable is a different post. */}
                      <div className="pfr" style={{ marginTop: 8 }}>
                        <div className="pfg"><div className="pfl">Posted At</div>
                          <input type="date" className="pfi" value={(d.postDate ?? "").slice(0, 10)} onChange={e => updateDeliverable(i, { postDate: e.target.value })} />
                        </div>
                        <div className="pfg"><div className="pfl">Views{fetchingMetrics ? " · fetching…" : ""}</div>
                          <input className="pfi" inputMode="numeric" value={d.views ?? ""} onChange={e => updateDeliverable(i, { views: metricFromInput(e.target.value) })} />
                        </div>
                      </div>
                      <div className="pfr">
                        <div className="pfg"><div className="pfl">Likes</div>
                          <input className="pfi" inputMode="numeric" value={d.likes ?? ""} onChange={e => updateDeliverable(i, { likes: metricFromInput(e.target.value) })} />
                        </div>
                        <div className="pfg"><div className="pfl">Comments</div>
                          <input className="pfi" inputMode="numeric" value={d.comments ?? ""} onChange={e => updateDeliverable(i, { comments: metricFromInput(e.target.value) })} />
                        </div>
                      </div>
                      {isBonusPost(d, dealTagged) && (
                        <button
                          type="button"
                          onClick={() => removeBonusPost(i)}
                          style={{ marginTop: 6, fontSize: 11, color: "#b91c1c", background: "none", border: 0, padding: 0, cursor: "pointer" }}
                        >
                          Remove bonus post
                        </button>
                      )}
                      </>)}
                    </div>
                  )
                })}
                {dealTagged && (
                  <div style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      onClick={addBonusPost}
                      className="pfi"
                      style={{ width: "auto", padding: "4px 10px", cursor: "pointer", whiteSpace: "nowrap" }}
                      title="The creator also posted somewhere the deal doesn't ask for"
                    >
                      + Add bonus post
                    </button>
                    <div className="text-[10px] text-gray-400 mt-1">
                      Any platform, even one not in the deal. Counts toward the post rate, not toward posts required. Saved with Update.
                    </div>
                  </div>
                )}
                {hasDeliverables && postUrlOrigin !== "stored" && (
                  <div className="text-[10px] text-gray-400 mt-1">
                    {postUrlOrigin === "detected" ? "Filled from Automatic Post Detection" : "Dropped from a detected post"} — Update to keep it.
                  </div>
                )}
              </div>

              {/* Post URL — typed, auto-filled from detection, or dropped from
                  the detected posts list above. All three end up as the same
                  form value and are saved by the same Save button. Replaced by
                  the per-deliverable links above when deliverables are set. */}
              {!hasDeliverables && (
              <div
                className="pfg"
                onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setUrlDropActive(true) }}
                onDragEnter={e => { e.preventDefault(); setUrlDropActive(true) }}
                onDragLeave={e => {
                  // Ignore the leave events fired while crossing child nodes.
                  if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                  setUrlDropActive(false)
                }}
                onDrop={handleUrlDrop}
              >
                <div className="pfl">Post URL</div>
                <input
                  ref={postUrlRef}
                  className="pfi"
                  style={urlDropActive ? { borderColor: "#1FAE5B", background: "#1FAE5B0D" } : undefined}
                  value={postData.postUrl}
                  onChange={e => { setPostData(d => ({ ...d, postUrl: e.target.value })); setPostUrlOrigin("stored") }}
                  placeholder="Paste a link, or drag a detected post here"
                />
                {urlDropActive ? (
                  <div className="text-[10px] text-[#0F6B3E] mt-1">Drop to use this post URL</div>
                ) : postUrlOrigin === "detected" ? (
                  <div className="text-[10px] text-gray-400 mt-1">
                    Filled from Automatic Post Detection — Update to keep it.
                  </div>
                ) : postUrlOrigin === "dropped" ? (
                  <div className="text-[10px] text-gray-400 mt-1">
                    Dropped from a detected post — Update to keep it.
                  </div>
                ) : null}
                <UgcFields
                  driveLink={postData.driveLink} onDriveLink={v => setPostData(d => ({ ...d, driveLink: v }))}
                  rights={inf.usageRights || ""}
                  brandId={brandId} driveConnected={driveConnected}
                />
              </div>
              )}
              {hasDeliverables ? (
                // Dates and metrics live on each deliverable above; here only
                // the influencer-level rating and the combined totals.
                <div className="pfr">
                  <div className="pfg"><div className="pfl">Internal Rating</div>
                    <select className="pfi" value={postData.internalRating} onChange={e => setPostData(d => ({ ...d, internalRating: e.target.value }))}>
                      <option value="">Select...</option>{[1,2,3,4,5].map(n => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </div>
                  <div className="pfg"><div className="pfl">Total (all deliverables)</div>
                    <div style={{ fontSize: 12, color: "#374151", padding: "8px 0" }}>
                      {(deliverableTotal("likes") ?? 0).toLocaleString()} likes · {(deliverableTotal("comments") ?? 0).toLocaleString()} comments · {(deliverableTotal("views") ?? 0).toLocaleString()} views
                    </div>
                  </div>
                </div>
              ) : (
                <>
              <div className="pfr">
                <div className="pfg"><div className="pfl">Posted At</div><input type="date" className="pfi" value={postData.postedAt} onChange={e => setPostData(d => ({ ...d, postedAt: e.target.value }))} /></div>
                <div className="pfg"><div className="pfl">Internal Rating</div>
                  <select className="pfi" value={postData.internalRating} onChange={e => setPostData(d => ({ ...d, internalRating: e.target.value }))}>
                    <option value="">Select...</option>{[1,2,3,4,5].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              </div>
              <div className="pfr">
                <div className="pfg"><div className="pfl">Likes</div><input className="pfi" value={postData.likes} onChange={e => setPostData(d => ({ ...d, likes: e.target.value }))} /></div>
                <div className="pfg"><div className="pfl">Comments</div><input className="pfi" value={postData.comments} onChange={e => setPostData(d => ({ ...d, comments: e.target.value }))} /></div>
              </div>
              <div className="pfg"><div className="pfl">Views{fetchingMetrics ? " · fetching…" : ""}</div><input className="pfi" value={postData.views} onChange={e => setPostData(d => ({ ...d, views: e.target.value }))} /></div>
                </>
              )}
              <div className="pfr">
                <div className="pfg"><div className="pfl">Script Status</div>
                  <select className="pfi" value={postData.scriptStatus} onChange={e => setPostData(d => ({ ...d, scriptStatus: e.target.value }))}>
                    <option value="">Select...</option><option value="n_a">N/A</option><option value="pending">Pending</option><option value="revision_requested">Revision Requested</option><option value="approved">Approved</option>
                  </select>
                </div>
                <div className="pfg"><div className="pfl">Content Status</div>
                  <select className="pfi" value={postData.contentStatus} onChange={e => setPostData(d => ({ ...d, contentStatus: e.target.value }))}>
                    <option value="">Select...</option><option value="n_a">N/A</option><option value="pending">Pending</option><option value="revision_requested">Revision Requested</option><option value="approved">Approved</option>
                  </select>
                </div>
              </div>
              <DrawerActionBar>
                <button className="btn-secondary" onClick={resetPostForm} disabled={savingPost}>Cancel</button>
                <button className="btn-primary" onClick={handleSavePost} disabled={savingPost} style={{ opacity: savingPost ? 0.6 : 1 }}>{savingPost ? "Saving…" : "Save Changes"}</button>
              </DrawerActionBar>
                </>
              )}
            </div>
          )}

          {/* ════ STATS TAB ════ */}
          {profileTab === 3 && (
            <InfluencerStatsTab brandId={brandId} brandInfluencerId={inf.id} allowManualEntry />
          )}

          {/* ════ PAID COLLAB DETAILS TAB ════ */}
          {profileTab === 4 && (
            <PaidCollabTab
              influencerName={inf.influencer}
              rateHint={inf.agreedRate ?? undefined}
              initialDeliverables={getDeliverables(inf.paidCollabData).map((d, i) => ({ ...d, postUrl: deliverablePostUrl(d, i, inf.postUrl) }))}
              initialPayment={inf.paidCollabData}
              onPaymentChange={(payment) => { onPaymentChange(inf, payment).then(ok => { if (!ok) onNotify("Couldn't save payment details", "error") }) }}
            />
          )}

          {/* ════ HISTORY TAB ════ */}
          {profileTab === 5 && (
            <HistoryTab brandId={brandId} biId={inf.id} />
          )}

          {/* ════ ATTRIBUTION TAB ════ */}
          {profileTab === 6 && (
            <AttributionTab brandId={brandId} brandInfluencerId={inf.id} firstName={(inf.influencer || inf.handle || "").split(" ")[0]} />
          )}

        </DrawerBody>
        {addPaidOpen && createPortal(
          <AddPaidDialog inf={inf} onSave={(fee, cur) => onAddPaid(inf.id, fee, cur)} onCancel={() => setAddPaidOpen(false)} />,
          document.body
        )}
        {addAffiliateOpen && createPortal(
          <AddAffiliateDialog inf={inf} onSave={(input) => onAddAffiliate(inf.id, input)} onCancel={() => setAddAffiliateOpen(false)} />,
          document.body
        )}
        {editDealOpen && createPortal(
          <EditDealDialog inf={inf} onSave={saveDeal} onCancel={() => setEditDealOpen(false)} />,
          document.body
        )}

        <style jsx>{`
          /* Fixed width, not min-width: a native select otherwise resizes to fit
             whichever option is currently selected — "Posted" is short but "For
             Order Creation" / "TikTok Shop + Paid" are not, so the row's total
             width (and therefore whether it wraps) used to change depending on
             what was picked, not just on screen size. overflow/ellipsis lets a
             longer label clip cleanly inside that fixed box instead of forcing
             it wider. */
          .ssel { font-size:11px; padding:5px 10px; border-radius:8px; border:.5px solid #f4b740; background:#fffbeb; color:#854f0b; cursor:pointer; font-family:inherit; font-weight:500; transition:all .15s; width:115px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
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
          .btn-primary { background:#1fae5b; color:#fff; border:none; padding:9px 20px; border-radius:8px; cursor:pointer; font-size:13px; font-weight:600; font-family:inherit; transition:background .15s; }
          .btn-secondary { background:transparent; color:#6b7280; border:1.5px solid #e5e7eb; padding:9px 18px; border-radius:8px; cursor:pointer; font-size:13px; font-weight:600; font-family:inherit; transition:background .15s,border-color .15s; }
          .btn-secondary:hover { background:#f9fafb; border-color:#d1d5db; }
          .btn-primary:hover { background:#0f6b3e; }
        `}</style>
      </DrawerShell>
    </>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function ClosedPage() {
  return (
    <Suspense fallback={<BoardSkeleton label="Fetching data..." />}>
      <PostTrackerContent />
    </Suspense>
  )
}

function PostTrackerContent() {
  const session = useSession()
  const searchParams = useSearchParams()
  const brandId = searchParams.get("brandId") ?? undefined
  const { canApproveInfluencers, loading: capabilitiesLoading } = useBrandCapabilities(brandId)
  // The brand's own niches / locations — the lists added in the Influencers List.
  const { niches: brandNiches, locations: brandLocations } = useBrandTaxonomy(brandId ?? null)
  const canApprove = !capabilitiesLoading && canApproveInfluencers
  // Shared, cached gate. `status` stays undefined until the check resolves —
  // AutoPostDetectionCard's usePlanAccess treats a defined prop as "already
  // resolved, trust it", so a placeholder here would briefly unlock a premium
  // feature for free-tier users. A cached answer resolves on mount instead.
  const { isSubscribed, status: subscriptionStatus } = useSubscriptionGate(brandId)

  const { data, isLoading, error, hasGivenUp, updateColumn, markCompleted, updateDeal, updateUsageRights, addPaid, addAffiliate, updateAdCodes, updatePostDetails, updatePaidCollab, updateOrderDetails, refreshPostMetrics, isSaving, saveFailed, saveMessage, refetch } = useClosedData(brandId)

  // Same approach and constant as the Pipeline board (kanban/kanban-board.tsx)
  // — see there for why it's measured rather than a flat vh, and why this
  // depends on `isLoading`.
  const boardPanelRef = useRef<HTMLDivElement>(null)
  const [columnHeight, setColumnHeight] = useState<number | null>(null)

  useEffect(() => {
    function recomputeColumnHeight() {
      const panel = boardPanelRef.current
      if (!panel) return
      const top = panel.getBoundingClientRect().top
      const RESERVED_BELOW_TOP = 48
      const available = window.innerHeight - top - RESERVED_BELOW_TOP
      setColumnHeight(Math.max(220, Math.round(available)))
    }
    recomputeColumnHeight()
    window.addEventListener("resize", recomputeColumnHeight)
    return () => window.removeEventListener("resize", recomputeColumnHeight)
  }, [isLoading])

  const [view,                 setView]                 = useState<"Board"|"list">("Board")
  const [search,               setSearch]               = useState("")
  const [activeId,             setActiveId]             = useState<string|null>(null)
  const [selectedInf,          setSelectedInf]          = useState<ClosedInfluencer|null>(null)
  const [toastMsg,             setToastMsg]             = useState<string|null>(null)
  const [toastType,            setToastType]            = useState<"success"|"error">("success")
  const [showFilterPanel,      setShowFilterPanel]      = useState(false)
  // Name/handle filtering lives in the global search bar only — the panel
  // holds filters that search can't express.
  const [filters,              setFilters]              = useState<PostTrackerFilters>(EMPTY_FILTERS)
  const [selectedColumnStatus, setSelectedColumnStatus] = useState<ClosedColumn|null>(null)
  const [sortOrder,            setSortOrder]            = useState<"newest"|"oldest">("newest")
  // Filters apply live; Cancel restores what was set when the panel opened.
  const filterSnapshot = useRef<{ filters: PostTrackerFilters; sortOrder: "newest"|"oldest" } | null>(null)
  const cancelFilters = () => {
    if (filterSnapshot.current) { setFilters(filterSnapshot.current.filters); setSortOrder(filterSnapshot.current.sortOrder) }
    setShowFilterPanel(false)
  }

  // ── Bulk selection (list view) ─────────────────────────────────────────────
  // Keyed on brandInfluencer ids, so a selection survives scrolling, sorting,
  // searching and filter changes. Mirrors the Pipeline list view.
  const [selectedIds,       setSelectedIds]       = useState<Set<string>>(new Set())
  const [showBulkStageMenu, setShowBulkStageMenu] = useState(false)
  const [bulkBusy,          setBulkBusy]          = useState(false)
  const bulkMenuRef  = useRef<HTMLDivElement>(null)
  const bulkBtnRef   = useRef<HTMLButtonElement>(null)
  const selectAllRef = useRef<HTMLInputElement>(null)

  // Influencer(s) blocked from moving to Posted for want of a Post URL
  const [postUrlBlocked, setPostUrlBlocked] = useState<ClosedInfluencer[]>([])
  // Move refused because the row is already Posted (terminal). Holds the
  // intended target so the reset can be confirmed and then re-applied.
  const [resetBlocked, setResetBlocked] = useState<{ inf: ClosedInfluencer; target: ClosedColumn; issueNote?: string } | null>(null)
  // "N of M posts delivered" block with the reason override (INS-037).
  const [completeEarly, setCompleteEarly] = useState<{ inf: ClosedInfluencer; message: string } | null>(null)
  // Move(s) into Issues waiting on the required note (single row or bulk).
  const [issuePending, setIssuePending] = useState<{ targets: ClosedInfluencer[]; resetWorkflow?: boolean; bulk?: boolean } | null>(null)
  // Set when the drawer is opened from the warning's "Go to Post Details"
  const [drawerFocusPostUrl, setDrawerFocusPostUrl] = useState(false)

  const showToast = (msg: string, type: "success"|"error" = "success") => {
    setToastMsg(msg); setToastType(type); setTimeout(()=>setToastMsg(null),3000)
  }
  const sensors   = useSensors(useSensor(PointerSensor,{activationConstraint:{distance:5}}))

  // The drawer reads the row from the board's own data, not from the copy taken
  // when it opened. `selectedInf` was patched separately after each move's
  // request resolved — so with quick back-and-forth moves the responses landed
  // out of order and the drawer's Stage showed a different (or no) current stage
  // than the card. The board data is the one source every view now shares.
  const liveSelectedInf = useMemo(
    () => (selectedInf ? data.find(d => d.id === selectedInf.id) ?? selectedInf : null),
    [selectedInf, data]
  )

  // Deep link from the Content page: ?open=<brand influencer id> opens that
  // influencer's drawer once the board data has it (once, so closing it sticks).
  const openId = searchParams.get("open")
  const openedFromLink = useRef<string | null>(null)
  useEffect(() => {
    if (!openId || openedFromLink.current === openId) return
    const target = data.find(d => d.id === openId)
    if (target) { openedFromLink.current = openId; setSelectedInf(target) }
  }, [openId, data])

  const handleMove = useCallback(async (id: string, col: ClosedColumn, opts?: { resetWorkflow?: boolean; issueNote?: string }) => {
    if (!canApprove) {
      showToast("Only Owners and Managers can update post status", "error")
      return false
    }
    const inf = data.find(d=>d.id===id)
    // Every move INTO Issues goes through the required-note modal first; the
    // modal calls back into this handler with the note set.
    if (col === "Issues" && inf && inf.closedStatus !== "Issues" && opts?.issueNote === undefined) {
      setIssuePending({ targets: [inf], resetWorkflow: opts?.resetWorkflow })
      return false
    }
    const notes = opts?.issueNote !== undefined && inf ? appendIssueNote(inf.notes, opts.issueNote) : undefined
    // A manual move to Posted needs evidence of a published post — either a
    // Post URL or a post already found by Automatic Post Detection.
    if (col === "Posted" && inf && !canEnterPosted(inf)) {
      setPostUrlBlocked([inf])
      return false
    }
    const res = await updateColumn(id, col, { resetWorkflow: opts?.resetWorkflow, notes })
    if (res.ok) {
      showToast(`${inf?.influencer} moved to ${col}`)
      setSelectedInf(p => p?.id===id ? {...p, closedStatus: col, ...(notes !== undefined && { notes })} : p)
    } else if (res.terminal && inf) {
      // Posted is final. Offer the explicit reset rather than failing silently.
      // The issue note is carried so the reset does not ask for it again.
      setResetBlocked({ inf, target: col, issueNote: opts?.issueNote })
    } else {
      showToast(res.error || "Failed to move", "error")
    }
    return res.ok
  }, [data, updateColumn, canApprove])

  const handleComplete = useCallback(async (id: string) => {
    if (!canApprove) {
      showToast("Only Owners and Managers can update post status", "error")
      return
    }
    const inf = data.find(d=>d.id===id)
    // Same rule as the server: open the dialog straight away rather than
    // flashing the card into Completed and back.
    if (inf) {
      const ugc = isUgcOnly(inf.campaignType) || isUgcDeal(inf.campaignType)
      const progress = postsProgress(inf.paidCollabData, inf.postUrl, ugc, inf.driveLink)
      if (inf.closedStatus === "Posted" && !progress.complete) {
        setCompleteEarly({ inf, message: completionBlockedMessage(progress, ugc) })
        return
      }
    }
    const res = await markCompleted(id, true)
    if (res.ok) {
      showToast(`${inf?.influencer} marked as completed`)
      setSelectedInf(p => p?.id===id ? {...p, completed: true} : p)
    } else if (res.reasonRequired && inf) {
      // Not every required post is in (INS-037): explain, and let an
      // owner/manager complete it anyway with a reason.
      setCompleteEarly({ inf, message: res.error || "Not every required post is delivered yet." })
    } else {
      showToast(res.error || "Failed to mark as completed", "error")
    }
  }, [data, markCompleted, canApprove])

  const confirmCompleteEarly = useCallback(async (inf: ClosedInfluencer, reason: string) => {
    setCompleteEarly(null)
    const res = await markCompleted(inf.id, true, reason)
    if (res.ok) {
      showToast(`${inf.influencer} marked as completed`)
      setSelectedInf(p => p?.id===inf.id ? {...p, completed: true} : p)
    } else {
      showToast(res.error || "Failed to mark as completed", "error")
    }
  }, [markCompleted])

  const handleStageSelect = useCallback(async (id: string, stage: StageView): Promise<boolean> => {
    const inf = data.find(d=>d.id===id)
    if (!inf || stage === stageView(inf)) return false
    if (stage === "Completed") {
      if (inf.closedStatus !== "Posted") {
        showToast("Only a Posted creator can be completed. It moves there after the last post.", "error")
        return false
      }
      await handleComplete(id)
      return false
    }
    if (stage === "Posted" && inf.completed) {
      if (!canApprove) {
        showToast("Only Owners and Managers can update post status", "error")
        return false
      }
      const res = await markCompleted(id, false)
      if (res.ok) {
        showToast(`${inf.influencer} moved back to Posted`)
        setSelectedInf(p => p?.id===id ? {...p, completed: false} : p)
      } else {
        showToast(res.error || "Failed to move", "error")
      }
      return false
    }
    return handleMove(id, stage)
  }, [data, handleComplete, handleMove, markCompleted, canApprove])

  const filteredData = useMemo(() => {
    let result = data.filter(inf =>
      inf.influencer.toLowerCase().includes(search.toLowerCase()) ||
      inf.handle.toLowerCase().includes(search.toLowerCase())
    )
    if (selectedColumnStatus)     result = result.filter(inf=>inf.closedStatus===selectedColumnStatus)
    if (filters.location!=="all") result = result.filter(inf=>inf.location===filters.location)
    if (filters.niche!=="all")    result = result.filter(inf=>inf.niche===filters.niche)
    if (filters.stages.length)    result = result.filter(inf=>filters.stages.includes(stageFilterOf(inf)))
    // Rows with no collab type set read as Gifting, matching CampaignBadge
    if (filters.types.length)     result = result.filter(inf=>filters.types.includes(inf.campaignType ?? "gifting"))
    if (filters.platforms.length) result = result.filter(inf=>filters.platforms.includes(getPlatformLabel(inf.platform)))
    result = [...result].sort((a,b)=>{
      const da = new Date(a.createdAt ?? 0).getTime()
      const db = new Date(b.createdAt ?? 0).getTime()
      return sortOrder === "newest" ? db - da : da - db
    })
    return result
  }, [data, search, selectedColumnStatus, filters, sortOrder])

  // ── Bulk selection helpers ─────────────────────────────────────────────────
  // Ids that no longer exist in the dataset are ignored rather than pruned in
  // an effect, so the count can never overstate what's actually selected.
  const selectedInfluencers = useMemo(() => data.filter(d => selectedIds.has(d.id)), [data, selectedIds])
  const selectedCount       = selectedInfluencers.length
  const allVisibleSelected  = filteredData.length > 0 && filteredData.every(d => selectedIds.has(d.id))
  const someVisibleSelected = filteredData.some(d => selectedIds.has(d.id))

  const clearSelection   = () => setSelectedIds(new Set())
  const toggleRowSelection = (id: string) => setSelectedIds(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const toggleSelectAllVisible = () => setSelectedIds(prev => {
    const next = new Set(prev)
    if (allVisibleSelected) filteredData.forEach(d => next.delete(d.id))
    else filteredData.forEach(d => next.add(d.id))
    return next
  })

  // Header checkbox shows a partial state when only some visible rows are selected
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someVisibleSelected && !allVisibleSelected
  }, [someVisibleSelected, allVisibleSelected])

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

  // ── Bulk stage move ────────────────────────────────────────────────────────
  // Reuses the same per-row `updateColumn` that the single-row dropdown, the
  // card arrows and drag-and-drop all use — no new endpoint, no duplicated
  // stage logic. Concurrency is capped rather than serial: `updateColumn`
  // restores only its own row on failure, so overlapping calls cannot undo each
  // other's successful writes (see BULK_CONCURRENCY).
  const runBulkStageMove = async (col: ClosedColumn, issueNote?: string) => {
    const candidates = selectedInfluencers.filter(d => d.closedStatus !== col)

    // Bulk moves into Issues need the same required note as a single move.
    if (col === "Issues" && issueNote === undefined && candidates.length > 0) {
      setIssuePending({ targets: candidates, bulk: true })
      return
    }

    // Same rule as the single-row paths: no post evidence, no manual move to
    // Posted. If any selected row has neither a Post URL nor a detected post,
    // block the whole batch and name them, rather than silently moving a subset.
    if (col === "Posted") {
      const missing = candidates.filter(d => !canEnterPosted(d))
      if (missing.length > 0) {
        setPostUrlBlocked(missing)
        return
      }
    }

    const targets = candidates
    const skipped = selectedCount - targets.length
    if (targets.length === 0) {
      showToast(`Nothing to move — the selected influencers are already in ${col}`)
      return
    }

    setBulkBusy(true)
    const failedIds: string[] = []
    let moved = 0
    let terminalSkipped = 0

    // Capped concurrency, not one request per selected row: the Prisma pool is
    // capped at connection_limit=3, so unbounded parallel writes queue against
    // three connections and cross the 10s pool timeout. `updateColumn` restores
    // only its own row on failure, so overlapping calls cannot undo each
    // other's successful writes.
    let cursor = 0
    const worker = async () => {
      while (cursor < targets.length) {
        const target = targets[cursor++]
        // Derived views are marked stale once after the run, not per row.
        const notes = issueNote !== undefined ? appendIssueNote(target.notes, issueNote) : undefined
        const res = await updateColumn(target.id, col, { deferDerivedInvalidation: true, notes })
        if (res.ok) {
          moved += 1
          setSelectedInf(p => (p?.id === target.id ? { ...p, closedStatus: col, ...(notes !== undefined && { notes }) } : p))
        } else {
          // Already Posted — counted separately so the toast can say why, rather
          // than reporting a generic failure the user can't act on.
          if (res.terminal) terminalSkipped += 1
          failedIds.push(target.id)
        }
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(BULK_CONCURRENCY, targets.length) }, worker)
    )

    // One invalidation for the whole run. This board's own entry is excluded —
    // already correct from the optimistic writes.
    if (moved > 0 && brandId) {
      invalidateInfluencerDerivedCaches(brandId, [closedCacheKey(brandId)])
    }
    setBulkBusy(false)

    // Keep only failures selected so they can be retried directly
    setSelectedIds(new Set(failedIds))

    const skippedNote = skipped > 0 ? ` · ${skipped} skipped` : ""
    const terminalNote = terminalSkipped > 0
      ? ` · ${terminalSkipped} already Posted (reset the workflow to move ${terminalSkipped === 1 ? "it" : "them"})`
      : ""
    showToast(
      failedIds.length === 0
        ? `${moved} influencer${moved === 1 ? "" : "s"} moved to ${col} ✓${skippedNote}`
        : `${moved} moved to ${col}, ${failedIds.length} failed${skippedNote}${terminalNote} — the failed ones are still selected`,
      failedIds.length === 0 ? "success" : "error"
    )
  }

  const handleBulkStageSelect = (col: ClosedColumn) => {
    setShowBulkStageMenu(false)
    if (!canApprove) { showToast("Only Owners and Managers can update post status"); return }
    if (selectedCount === 0) return
    void runBulkStageMove(col)
  }

  const activeFilterCount  =
    (filters.location!=="all" ? 1 : 0) +
    (filters.niche!=="all" ? 1 : 0) +
    filters.stages.length +
    filters.types.length +
    filters.platforms.length +
    (search ? 1 : 0) +
    (selectedColumnStatus ? 1 : 0)
  const hasActiveFilters   = activeFilterCount > 0
  const activeInf          = activeId ? data.find(d=>d.id===activeId) : null
  const selectedColumnInfo = selectedColumnStatus ? COLUMNS.find(col=>col.key===selectedColumnStatus) : null
  const getItemsByColumn   = (columnKey: ClosedColumn) => filteredData.filter(item=>item.closedStatus===columnKey)
  // "Completed" is a board view over Posted, not a stage of its own: a Posted
  // row whose every deliverable has a post link moves there automatically.
  // Marked completed from the Posted column ("Mark as completed").
  const isCompleted        = (inf: ClosedInfluencer) => inf.completed === true

  const handleDragStart = (event: DragStartEvent) => setActiveId(event.active.id as string)
  const handleDragEnd   = async (event: DragEndEvent) => {
    const {active,over} = event
    setActiveId(null)
    if (!over) return
    const id     = active.id as string
    const newCol = over.id as ClosedColumn
    const inf    = data.find(d=>d.id===id)
    if (!inf||inf.closedStatus===newCol) return
    await handleMove(id, newCol)
  }

  const handlePostDetailsChange = useCallback(async (
    id: string,
    fields: PostDetailsFields,
    options?: { markPosted?: boolean }
  ): Promise<UpdateColumnResult> => {
    const res = await updatePostDetails(id, fields, options)
    if (res.ok) {
      setSelectedInf(p => {
        if (p?.id !== id) return p
        const next: ClosedInfluencer = {
          ...p,
          ...(fields.postUrl !== undefined && { postUrl: fields.postUrl.trim() || null }),
          ...(fields.postedAt !== undefined && { postedAt: fields.postedAt || null }),
          ...(fields.likes !== undefined && { likesCount: parseMetricInput(fields.likes) }),
          ...(fields.comments !== undefined && { commentsCount: parseMetricInput(fields.comments) }),
          ...(fields.views !== undefined && { viewsCount: parseMetricInput(fields.views) }),
          ...(fields.internalRating !== undefined && {
            internalRating: fields.internalRating === "" ? null : Number(fields.internalRating),
          }),
          ...(fields.scriptStatus !== undefined && { scriptStatus: fields.scriptStatus }),
          ...(fields.contentStatus !== undefined && { contentStatus: fields.contentStatus }),
          ...(fields.paidCollabData !== undefined && { paidCollabData: fields.paidCollabData }),
          ...(options?.markPosted && { closedStatus: "Posted" as ClosedColumn }),
        }
        return next
      })
    }
    return res
  }, [updatePostDetails])

  const handlePaymentChange = useCallback(async (inf: ClosedInfluencer, payment: PaidCollabPayment) => {
    const paidCollabData = {
      ...(inf.paidCollabData ?? {}),
      payStructure: payment.payStructure,
      milestoneStatuses: payment.milestoneStatuses,
      paymentMethod: payment.paymentMethod,
    } as PaidCollabData
    const ok = await updatePaidCollab(inf.id, paidCollabData, payment.agreedRate)
    if (ok) setSelectedInf(p => p?.id === inf.id ? { ...p, paidCollabData, agreedRate: payment.agreedRate } : p)
    return ok
  }, [updatePaidCollab])

  const handleRefreshMetrics = useCallback(async (id: string) => {
    const m = await refreshPostMetrics(id)
    if (m.ok) {
      setSelectedInf(p => p?.id !== id ? p : {
        ...p,
        ...(m.likes    != null && { likesCount:    m.likes }),
        ...(m.comments != null && { commentsCount: m.comments }),
        ...(m.views    != null && { viewsCount:    m.views }),
      })
    }
    return m
  }, [refreshPostMetrics])

  const handleOrderDetailsChange = useCallback(async (id: string, fields: OrderDetailsFields): Promise<boolean> => {
    const ok = await updateOrderDetails(id, fields)
    if (ok) {
      setSelectedInf(p => (p?.id !== id ? p : {
        ...p,
        ...(fields.trackingNumber !== undefined && { trackingNumber: fields.trackingNumber || null }),
        ...(fields.shippedAt !== undefined && { shippedAt: fields.shippedAt || null }),
        ...(fields.deliveredAt !== undefined && { deliveredAt: fields.deliveredAt || null }),
        ...(fields.deadline !== undefined && { deadline: fields.deadline || null }),
        ...(fields.currency !== undefined && { currency: fields.currency || null }),
        ...(fields.deliverables !== undefined && { deliverables: fields.deliverables || null }),
      }))
    }
    return ok
  }, [updateOrderDetails])


  const handleUsageRightsChange = useCallback(async (id: string, patch: UsageRightsPatch): Promise<boolean> => {
    if (!canApprove) {
      showToast("Only Owners and Managers can change usage rights")
      return false
    }
    const ok = await updateUsageRights(id, patch)
    if (ok) {
      setSelectedInf(p => {
        if (p?.id !== id) return p
        if (!patch.usageRights) return { ...p, ...patch }
        const deliverables = p.paidCollabData?.deliverables && withoutPostUsageRights(p.paidCollabData.deliverables)
        return { ...p, ...patch, ...(deliverables ? { paidCollabData: { ...p.paidCollabData, deliverables } as typeof p.paidCollabData } : {}) }
      })
      showToast(patch.usageRights
        ? `Usage rights: ${usageRightsLabel(patch.usageRights)}`
        : `Usage rights period: ${usageRightsPeriodLabel(patch.usageRightsPeriod)}`)
    } else showToast("Failed to update usage rights", "error")
    return ok
  }, [updateUsageRights, canApprove])

  const handleAddPaid = useCallback(async (id: string, agreedRate: number, currency: string): Promise<boolean> => {
    if (!canApprove) {
      showToast("Only Owners and Managers can add Paid")
      return false
    }
    const res = await addPaid(id, agreedRate, currency)
    if (res.ok) {
      setSelectedInf(p => (p?.id === id && p.collab ? { ...p, collab: { ...p.collab, paid: true }, agreedRate, currency } : p))
      showToast(`Paid added · ${formatMoney(agreedRate, currency)}`)
    } else showToast(res.error ?? "Failed to add Paid", "error")
    return res.ok
  }, [addPaid, canApprove])

  const handleAddAffiliate = useCallback(async (id: string, input: AddAffiliateInput): Promise<boolean> => {
    if (!canApprove) {
      showToast("Only Owners and Managers can add Affiliate")
      return false
    }
    const res = await addAffiliate(id, input)
    if (res.ok) {
      setSelectedInf(p => (p?.id === id && p.collab ? {
        ...p,
        collab: { ...p.collab, affiliate: primaryMethod(input.affiliateSetup), affiliateSetup: input.affiliateSetup },
        ...(input.commissionFixed != null ? { commissionFixed: input.commissionFixed } : {}),
        ...(input.commissionRate != null ? { commissionRate: input.commissionRate, commissionFixed: null } : {}),
      } : p))
      showToast("Affiliate added")
    } else showToast(res.error ?? "Failed to add Affiliate", "error")
    return res.ok
  }, [addAffiliate, canApprove])

  const handleAdCodesChange = useCallback(async (id: string, adCodes: AdCode[]): Promise<boolean> => {
    if (!canApprove) {
      showToast("Only Owners and Managers can change ad codes")
      return false
    }
    const ok = await updateAdCodes(id, adCodes)
    if (ok) {
      setSelectedInf(p => (p?.id === id ? { ...p, adCodes } : p))
      showToast("Ad codes saved")
    } else showToast("Failed to save ad codes", "error")
    return ok
  }, [updateAdCodes, canApprove])

  const handleDealChange = useCallback(async (id: string, deal: DealInput): Promise<boolean> => {
    if (!canApprove) {
      showToast("Only Owners and Managers can edit the deal")
      return false
    }
    const ok = await updateDeal(id, deal)
    if (ok) {
      setSelectedInf(p => {
        if (p?.id !== id) return p
        const deliverables = deliverablesForDeal(p.paidCollabData?.deliverables, deal, p.postUrl)
        return { ...p, deal: { ...deal, confirmed: true }, paidCollabData: { ...(p.paidCollabData ?? {}), deliverables } as typeof p.paidCollabData }
      })
      showToast("Posts required updated")
      refetch()
    } else showToast("Failed to update the deal", "error")
    return ok
  }, [updateDeal, canApprove, refetch])

  const handleColumnClick = (column: typeof COLUMNS[0]) => {
    setSelectedColumnStatus(column.key)
    setView("list")
    showToast(`Showing "${column.title}"`)
  }
  const clearColumnFilter = () => { setSelectedColumnStatus(null); showToast("Showing all influencers") }

  if (!brandId) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <div className="flex flex-col items-center gap-5 max-w-sm w-full px-6 text-center">
          <div className="w-14 h-14 rounded-2xl bg-white border border-gray-200 shadow-sm flex items-center justify-center">
            <svg
              className="w-7 h-7 text-gray-400"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.5}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3.75 21h16.5M4.5 3h15M5.25 3v18m13.5-18v18M9 6.75h1.5m-1.5 3h1.5m-1.5 3h1.5m3-6H15m-1.5 3H15m-1.5 3H15M9 21v-3.375c0-.621.504-1.125 1.125-1.125h3.75c.621 0 1.125.504 1.125 1.125V21"
              />
            </svg>
          </div>
          <div className="flex flex-col gap-1.5">
            <h2 className="text-base font-semibold text-gray-900">No workspace selected</h2>
            <p className="text-sm text-gray-500 leading-relaxed">
              Choose a workspace from the dropdown above to view and manage your post tracker.
            </p>
          </div>
        </div>
      </div>
    )
  }

  if (isLoading) return <BoardSkeleton label="Fetching data..." />
  // Two conditions, both required, before the page is given over to a fallback:
  //
  //   data.length === 0  there is genuinely nothing to show. A failed
  //                      BACKGROUND refresh on a board that already has rows
  //                      keeps the rows and reports itself through the inline
  //                      notice below the toolbar instead.
  //   hasGivenUp         no automatic retry is still coming. A transient blip
  //                      (a dropped connection, a moment of pool exhaustion)
  //                      is retried silently and keeps the skeleton above —
  //                      gating on `error` alone is what put a bare
  //                      "Failed to fetch" screen in front of the user for a
  //                      failure that resolved itself a second later.
  if (hasGivenUp && data.length === 0) return <div className="flex flex-col items-center justify-center h-64 gap-3"><p className="text-gray-600 text-sm">{error}</p><button onClick={refetch} className="text-[13px] px-4 py-2 rounded-lg border border-gray-200 hover:bg-gray-50 transition">Retry</button></div>

  return (
    <SubscriptionGate isSubscribed={isSubscribed} status={subscriptionStatus} featureName="Post Tracker">
      <div className="flex flex-col gap-3 p-3 sm:p-4">
      {/* Save state lives in the bottom-right corner, clear of the board columns
          and the bulk action bar — the shared pill, same as every other board. */}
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
        {toastMsg && (
          <div className={`flex h-9 max-w-full items-center rounded-lg px-3 shadow-lg text-white text-sm font-medium whitespace-nowrap animate-in slide-in-from-top-2 ${toastType === "error" ? "bg-red-600" : "bg-[#1FAE5B]"}`}>
            <span className="truncate">{toastMsg}</span>
          </div>
        )}
      </div>

      {/* A refresh failed but the board still has its last good rows — say so
          inline instead of replacing the board (see the error gate above).
          hasGivenUp, not error: while the bounded retry is still running there
          is nothing for the user to do, so the board just stays as it is. */}
      {hasGivenUp && data.length > 0 && (
        <StaleDataNotice message={error ?? ""} onRetry={refetch} />
      )}

      {postUrlBlocked.length>0&&(
        <PostUrlRequiredDialog
          // With one influencer we can take the user straight to its Post tab;
          // for a bulk rejection there's no single record to open.
          onGoToPostDetails={postUrlBlocked.length===1 ? ()=>{
            const target = postUrlBlocked[0]
            setPostUrlBlocked([])
            setDrawerFocusPostUrl(true)
            setSelectedInf(target)
          } : null}
          onCancel={()=>setPostUrlBlocked([])}
        />
      )}

      {issuePending&&(
        <IssueNoteModal
          targets={issuePending.targets}
          onConfirm={note=>{
            const pending = issuePending
            setIssuePending(null)
            if (pending.bulk) void runBulkStageMove("Issues", note)
            else void handleMove(pending.targets[0].id, "Issues", { resetWorkflow: pending.resetWorkflow, issueNote: note })
          }}
          onCancel={()=>setIssuePending(null)}
        />
      )}

      {completeEarly&&(
        <CompleteEarlyDialog
          influencerName={completeEarly.inf.influencer}
          message={completeEarly.message}
          onConfirm={(reason)=>void confirmCompleteEarly(completeEarly.inf, reason)}
          onCancel={()=>setCompleteEarly(null)}
        />
      )}

      {resetBlocked&&(
        <ResetWorkflowDialog
          influencerName={resetBlocked.inf.influencer}
          target={resetBlocked.target}
          onConfirm={async()=>{
            const { inf, target, issueNote } = resetBlocked
            setResetBlocked(null)
            // Same handler, now with the explicit administrator override.
            await handleMove(inf.id, target, { resetWorkflow: true, issueNote })
          }}
          onCancel={()=>setResetBlocked(null)}
        />
      )}

      {selectedInf&&(
        <ProfileDrawer
          // Remount when the target or the "jump to Post URL" intent changes,
          // so initialTab/focus apply even if the drawer is already open.
          key={`${selectedInf.id}${drawerFocusPostUrl ? ":post" : ""}`}
          inf={liveSelectedInf ?? selectedInf} brandId={brandId}
          onClose={()=>{ setSelectedInf(null); setDrawerFocusPostUrl(false) }}
          onNotify={showToast}
          onStageSelect={handleStageSelect} onUsageRightsChange={handleUsageRightsChange} onAddPaid={handleAddPaid} onAddAffiliate={handleAddAffiliate} onAdCodesChange={handleAdCodesChange} onDealChange={handleDealChange}
          onPostDetailsChange={handlePostDetailsChange} onRefreshMetrics={handleRefreshMetrics} onOrderDetailsChange={handleOrderDetailsChange}
          onPaymentChange={handlePaymentChange}
          canApproveInfluencers={canApprove}
          subscriptionStatus={subscriptionStatus}
          initialTab={drawerFocusPostUrl ? 2 : 0} focusPostUrl={drawerFocusPostUrl} onContentChanged={refetch}/>
      )}

      {/* ── Single inline toolbar row — matches Manage Influencers layout ── */}
      <div className="flex items-center gap-2 flex-wrap">
        {/* Search */}
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <IconSearch size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"/>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search influencer..."
            data-tour="post-tracker-search"
            className="w-full pl-9 pr-3 h-9 border border-[#0F6B3E]/20 rounded-lg outline-none focus:ring-2 focus:ring-[#1FAE5B] text-sm"/>
        </div>

        {/* Filters */}
        <div className="relative">
          <button onClick={()=>{ if (!showFilterPanel) filterSnapshot.current = { filters, sortOrder }; setShowFilterPanel(!showFilterPanel) }}
            data-tour="post-tracker-filters"
            className={`h-9 px-3 rounded-lg text-sm flex items-center gap-1.5 border transition-colors ${hasActiveFilters?"bg-[#1FAE5B] text-white border-[#1FAE5B]":"border-[#0F6B3E]/20 hover:border-[#0F6B3E]/40"}`}>
            <IconFilter size={15}/> Filters
            {activeFilterCount > 0 && (
              <span className={`text-[10px] font-bold rounded-full w-4 h-4 flex items-center justify-center ${hasActiveFilters?"bg-white/20 text-white":"bg-[#1FAE5B] text-white"}`}>
                {activeFilterCount}
              </span>
            )}
          </button>
          {showFilterPanel&&(
            <div className="absolute top-full left-0 mt-2 bg-white border border-gray-200 rounded-xl shadow-lg z-30 w-[420px] max-w-[90vw] max-h-[calc(100vh-240px)] overflow-y-auto p-4">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold text-gray-800 uppercase tracking-wide">Filter by</span>
                {hasActiveFilters&&<button className="text-xs text-gray-400 hover:text-red-500 transition flex items-center gap-1" onClick={()=>setFilters(EMPTY_FILTERS)}><IconX size={12}/> Clear all</button>}
              </div>
              <div className="flex flex-col gap-3">
                <TagSelect label="Post Stage" options={STAGE_FILTER_OPTIONS} selected={filters.stages}
                  onChange={v=>setFilters(p=>({...p,stages:v as StageFilter[]}))}
                  colorClass="bg-purple-50 text-purple-700 border-purple-200"/>
                <div className="border-t border-gray-100"/>
                <TagSelect label="Post Type" options={CAMPAIGN_TYPES.map(t=>({value:t.value,label:t.label}))} selected={filters.types}
                  onChange={v=>setFilters(p=>({...p,types:v}))}
                  colorClass="bg-amber-50 text-amber-700 border-amber-200"/>
                <div className="border-t border-gray-100"/>
                <TagSelect label="Platform" options={DEFAULT_PLATFORMS.map(pl=>({value:pl,label:pl}))} selected={filters.platforms}
                  onChange={v=>setFilters(p=>({...p,platforms:v}))}
                  colorClass="bg-blue-50 text-blue-700 border-blue-200"/>
                <div className="border-t border-gray-100"/>
                <div className="grid grid-cols-2 gap-x-3 gap-y-3">
                  <div className="flex flex-col gap-1"><label className="text-xs text-gray-500">Location</label><select value={filters.location} onChange={e=>setFilters(p=>({...p,location:e.target.value}))} className="px-3 py-2 border border-gray-200 rounded-lg text-sm bg-gray-50 focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] appearance-none cursor-pointer"><option value="all">All Locations</option>{brandLocations.map(l=><option key={l.id}>{l.name}</option>)}</select></div>
                  <div className="flex flex-col gap-1"><label className="text-xs text-gray-500">Niche</label><select value={filters.niche} onChange={e=>setFilters(p=>({...p,niche:e.target.value}))} className="px-3 py-2 border border-gray-200 rounded-lg text-sm bg-gray-50 focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] appearance-none cursor-pointer"><option value="all">All Niches</option>{brandNiches.map(n=><option key={n.id}>{n.name}</option>)}</select></div>
                </div>
              </div>
              {/* Sort inside filter panel */}
              <div className="mt-3 pt-3 border-t border-gray-100">
                <label className="text-xs text-gray-500 block mb-2">Sort by date</label>
                <div className="flex gap-2">
                  <button onClick={()=>setSortOrder("newest")}
                    className={`flex-1 h-9 rounded-lg text-sm flex items-center justify-center gap-1.5 border font-medium transition-colors ${sortOrder==="newest"?"bg-[#1FAE5B] text-white border-[#1FAE5B]":"border-gray-200 text-gray-600 hover:border-gray-300"}`}>
                    <IconChevronDown size={14}/> Newest
                  </button>
                  <button onClick={()=>setSortOrder("oldest")}
                    className={`flex-1 h-9 rounded-lg text-sm flex items-center justify-center gap-1.5 border font-medium transition-colors ${sortOrder==="oldest"?"bg-[#1FAE5B] text-white border-[#1FAE5B]":"border-gray-200 text-gray-600 hover:border-gray-300"}`}>
                    <IconChevronUp size={14}/> Oldest
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 mt-3 pt-3 border-t border-gray-100">
                <button className="px-5 py-1.5 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:border-gray-300 transition" onClick={cancelFilters}>Cancel</button>
                <button className="px-5 py-1.5 bg-[#1FAE5B] text-white rounded-lg text-sm font-medium hover:bg-[#178a48] transition" onClick={()=>setShowFilterPanel(false)}>Apply</button>
              </div>
            </div>
          )}
        </div>
        {/* Count */}
        <span className="text-sm text-gray-500 whitespace-nowrap ml-1">
          {filteredData.length} of {data.length} influencer{data.length!==1?"s":""}
        </span>

        {/* Real freshness, from the shared cache entry this board renders
            from — same component and placement on every board. */}
        <DataSyncStatus cacheKey={brandId ? `/api/brand/${brandId}/closed` : null} />

        {/* Spacer */}
        <div className="flex-1"/>

        {/* View toggle */}
{/* View toggle */}
<div className="inline-flex h-9 items-center rounded-lg border border-[#0F6B3E]/20 bg-white p-1" data-tour="post-tracker-view-toggle">
  <button
    onClick={() => {
      setView("Board")
      setSelectedColumnStatus(null)
    }}
    className={`h-7 px-3 rounded-md text-sm flex items-center gap-1.5 transition-all ${
      view === "Board"
        ? "bg-[#1FAE5B] text-white shadow-sm"
        : "text-gray-600 hover:bg-gray-50 hover:text-[#0F6B3E]"
    }`}
  >
    <IconLayoutKanban size={15} />
    {/* Board */}
  </button>

  <button
    onClick={() => {
      setView("list")
      setSelectedColumnStatus(null)
    }}
    className={`h-7 px-3 rounded-md text-sm flex items-center gap-1.5 transition-all ${
      view === "list"
        ? "bg-[#1FAE5B] text-white shadow-sm"
        : "text-gray-600 hover:bg-gray-50 hover:text-[#0F6B3E]"
    }`}
  >
    <IconList size={15} />
    {/* List */}
  </button>
</div>
      </div>

      {brandId && <DetectionNothingToWatchBanner brandId={brandId} />}

      {/* ── KANBAN ── */}
      {view==="Board"&&(
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
          <div ref={boardPanelRef} className="rounded-xl border border-[#0F6B3E]/10 bg-white px-3 pt-3 pb-3 overflow-x-auto" style={{ scrollSnapType: "x proximity" }}>
            <div className="flex gap-3">

              {/* Main columns */}
              {/* The two hand-placed columns are excluded here and rendered after the
                  Exit separator below, in order: No post, then Issues. */}
              {COLUMNS.filter(c=>c.key!=="No post"&&c.key!=="Issues").map((col, colIndex) => {
                const items = col.key==="Posted"
                  ? getItemsByColumn(col.key).filter(inf=>!isCompleted(inf))
                  : getItemsByColumn(col.key)
                return (
                  <div key={col.key} className="w-[min(78vw,200px)] sm:w-auto sm:min-w-[200px] sm:max-w-[340px] sm:grow sm:basis-[200px] flex-shrink-0" style={{ scrollSnapAlign: "start", height: columnHeight ?? undefined }}>
                    <DroppableColumn id={col.key}>
                      {/* ── Column header — identical structure to pipeline ── */}
                      <div
                        className={`${col.color} text-white rounded-lg px-3 py-1.5 text-[13px] font-semibold flex items-center justify-between`}
                        data-tour={colIndex===0?"post-tracker-stage-columns":undefined}
                      >
                        <span
                          onClick={() => handleColumnClick(col)}
                          className="flex-1 cursor-pointer hover:opacity-90 transition-opacity truncate mr-2"
                        >
                          {col.title}
                        </span>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <ColumnInfoTooltip colKey={col.key} variant="dark" />
                        <span className="bg-white/20 text-white rounded-full px-2 py-0.5 text-xs">{items.length}</span>
                      </div>
                      </div>
                      {/* No description text here — it's in the tooltip */}
                      <div className="flex flex-col gap-2 flex-1 min-h-0 overflow-y-auto mt-2 pr-1">
                        {items.length===0?(
                          <div className="border-2 border-dashed border-gray-200 rounded-lg p-3 text-center text-xs text-gray-400">Drop here</div>
                        ):items.map(inf=>(
                          <DraggableCard key={inf.id} id={inf.id} onClick={()=>setSelectedInf(inf)} disabled={!canApprove}>
                            <PostTrackerCard inf={inf} onOpen={setSelectedInf} onMove={handleMove} onComplete={handleComplete} canApproveInfluencers={canApprove}/>
                          </DraggableCard>
                        ))}
                      </div>
                    </DroppableColumn>
                  </div>
                )
              })}

              {/* Completed — Posted rows marked completed. Not a drop target: a
                  card lands here through "Mark as completed" on the Posted
                  card, which requires every deliverable to have a post link. */}
              {(()=>{
                const items = getItemsByColumn("Posted").filter(isCompleted)
                return (
                  <div className="w-[min(78vw,200px)] sm:w-auto sm:min-w-[200px] sm:max-w-[340px] sm:grow sm:basis-[200px] flex-shrink-0" style={{ scrollSnapAlign: "start", height: columnHeight ?? undefined }}>
                    <div className="flex flex-col gap-2 h-full rounded-lg">
                      <div className="bg-[#1FAE5B] text-white rounded-lg px-3 py-1.5 text-[13px] font-semibold flex items-center justify-between">
                        <span className="flex-1 truncate mr-2">Completed</span>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <InfoTooltip iconClassName="border-white/60 text-white">
                            <p className="font-semibold text-gray-900 mb-1 text-[11px]">{COMPLETED_COLUMN_INFO.title}</p>
                            <p className="text-gray-600">{COMPLETED_COLUMN_INFO.description}</p>
                          </InfoTooltip>
                          <span className="bg-white/20 text-white rounded-full px-2 py-0.5 text-xs">{items.length}</span>
                        </div>
                      </div>
                      <div className="flex flex-col gap-2 flex-1 min-h-0 overflow-y-auto mt-2 pr-1">
                        {items.length===0?(
                          <div className="border-2 border-dashed border-gray-200 rounded-lg p-3 text-center text-xs text-gray-400">All deliverables posted</div>
                        ):items.map(inf=>(
                          <DraggableCard key={inf.id} id={inf.id} onClick={()=>setSelectedInf(inf)} disabled={!canApprove}>
                            <PostTrackerCard inf={inf} onOpen={setSelectedInf} onMove={handleMove} onComplete={handleComplete} canApproveInfluencers={canApprove}/>
                          </DraggableCard>
                        ))}
                      </div>
                    </div>
                  </div>
                )
              })()}

              {/* Exit separator */}
              <div className="flex flex-col items-center justify-center px-2 flex-shrink-0">
                <div className="h-16 w-px bg-gray-200"/>
                <span className="text-[9px] font-bold text-gray-400 uppercase tracking-widest py-2">exit</span>
                <div className="h-16 w-px bg-gray-200"/>
              </div>

              {/* No post — exit column, consistent with pipeline NI column */}
              {(()=>{
                const col   = COLUMNS.find(c=>c.key==="No post")!
                const items = getItemsByColumn(col.key)
                return (
                  <div className="w-[min(78vw,200px)] sm:w-auto sm:min-w-[200px] sm:max-w-[340px] sm:grow sm:basis-[200px] flex-shrink-0" style={{ scrollSnapAlign: "start", height: columnHeight ?? undefined }}>
                    <DroppableColumn id={col.key} isExit>
                      {/* Soft red style matching pipeline NI header */}
                      <div className="bg-red-100 text-red-700 border border-red-200 rounded-lg px-3 py-1.5 text-[13px] font-semibold flex items-center justify-between">
                        <span
                          onClick={() => handleColumnClick(col)}
                          className="flex-1 cursor-pointer hover:opacity-90 transition-opacity truncate mr-2"
                        >
                          {col.title}
                        </span>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <ColumnInfoTooltip colKey={col.key} variant="light" />
                          <span className="bg-red-200 text-red-700 rounded-full px-2 py-0.5 text-xs">{items.length}</span>
                        </div>
                      </div>
                      <div className="flex flex-col gap-2 flex-1 min-h-0 overflow-y-auto mt-2 pr-1">
                        {items.length===0?(
                          <div className="border-2 border-dashed border-red-200 rounded-lg p-3 text-center text-xs text-gray-400">Drop here</div>
                        ):items.map(inf=>(
                          <DraggableCard key={inf.id} id={inf.id} onClick={()=>setSelectedInf(inf)} disabled={!canApprove}>
                            <PostTrackerCard inf={inf} onOpen={setSelectedInf} onMove={handleMove} onComplete={handleComplete} canApproveInfluencers={canApprove}/>
                          </DraggableCard>
                        ))}
                      </div>
                    </DroppableColumn>
                  </div>
                )
              })()}

              {/* Issues — to the right of No post, past the Exit boundary.
                  Styled like the No post column (soft header, not the solid
                  bars the active stages use) because both sit outside the
                  forward flow, but purple rather than red: a row here is
                  stalled, not finished, and is expected to come back. */}
              {(()=>{
                const col   = COLUMNS.find(c=>c.key==="Issues")!
                const items = getItemsByColumn(col.key)
                return (
                  <div className="w-[min(78vw,200px)] sm:w-auto sm:min-w-[200px] sm:max-w-[340px] sm:grow sm:basis-[200px] flex-shrink-0" style={{ scrollSnapAlign: "start", height: columnHeight ?? undefined }}>
                    <DroppableColumn id={col.key}>
                      <div className="bg-purple-100 text-purple-700 border border-purple-200 rounded-lg px-3 py-1.5 text-[13px] font-semibold flex items-center justify-between">
                        <span
                          onClick={() => handleColumnClick(col)}
                          className="flex-1 cursor-pointer hover:opacity-90 transition-opacity truncate mr-2"
                        >
                          {col.title}
                        </span>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <ColumnInfoTooltip colKey={col.key} variant="light" />
                          <span className="bg-purple-200 text-purple-700 rounded-full px-2 py-0.5 text-xs">{items.length}</span>
                        </div>
                      </div>
                      <div className="flex flex-col gap-2 flex-1 min-h-0 overflow-y-auto mt-2 pr-1">
                        {items.length===0?(
                          <div className="border-2 border-dashed border-purple-200 rounded-lg p-3 text-center text-xs text-gray-400">Drop here</div>
                        ):items.map(inf=>(
                          <DraggableCard key={inf.id} id={inf.id} onClick={()=>setSelectedInf(inf)} disabled={!canApprove}>
                            <PostTrackerCard inf={inf} onOpen={setSelectedInf} onMove={handleMove} onComplete={handleComplete} canApproveInfluencers={canApprove}/>
                          </DraggableCard>
                        ))}
                      </div>
                    </DroppableColumn>
                  </div>
                )
              })()}
            </div>
          </div>
          <DragOverlay>
            {activeInf&&(
              <div className="bg-white border border-[#1FAE5B] rounded-lg p-3 shadow-lg rotate-1 w-[min(72vw,184px)] sm:w-[184px] ring-2 ring-[#1FAE5B]/20">
                <div className="font-medium text-sm text-gray-900">{activeInf.influencer}</div>
                <div className="text-xs text-gray-500 mt-0.5">@{activeInf.handle}</div>
                <div className="text-[11px] text-gray-400 mt-1">{activeInf.platform} · {activeInf.followers}</div>
              </div>
            )}
          </DragOverlay>
        </DndContext>
      )}

      {/* ── BULK ACTION TOOLBAR — list view, only with a live selection ── */}
      {view==="list" && selectedCount > 0 && (
        <div className="flex items-center gap-2 px-3 py-2 bg-blue-50 border border-blue-200 rounded-lg flex-wrap">
          <span className="text-xs text-blue-700 font-medium">{selectedCount} selected</span>

          <div className="relative ml-auto sm:ml-0">
            <button
              ref={bulkBtnRef}
              onClick={()=>setShowBulkStageMenu(v=>!v)}
              disabled={bulkBusy}
              aria-haspopup="menu"
              aria-expanded={showBulkStageMenu}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#1FAE5B] text-white rounded-lg hover:bg-[#178a48] transition disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] focus:ring-offset-1"
            >
              {bulkBusy ? (
                <><span className="w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin"/> Moving…</>
              ) : (
                <>Move to Stage <IconChevronDown size={13}/></>
              )}
            </button>
            {showBulkStageMenu && !bulkBusy && (
              <div
                ref={bulkMenuRef}
                role="menu"
                aria-label="Move selected influencers to stage"
                className="absolute left-0 top-full mt-1 z-50 bg-white border border-gray-200 rounded-lg shadow-xl w-52 py-1"
              >
                {COLUMNS.map(col=>(
                  <button
                    key={col.key}
                    role="menuitem"
                    onClick={()=>handleBulkStageSelect(col.key)}
                    className="flex items-center gap-2 w-full text-left px-3 py-2 text-xs text-gray-700 hover:bg-gray-50 focus:bg-gray-50 focus:outline-none transition"
                  >
                    <span className={`w-2 h-2 rounded-full ${col.color}`}/>
                    {col.title}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            onClick={clearSelection}
            disabled={bulkBusy}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 rounded-lg hover:bg-blue-100 transition disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-blue-400 focus:ring-offset-1"
          >
            <IconX size={13}/> Clear Selection
          </button>
        </div>
      )}

      {/* ── LIST ── */}
      {view==="list"&&(
        <div className="bg-white border rounded-xl overflow-hidden">
          {selectedColumnStatus&&selectedColumnInfo&&(
            <div className={`${selectedColumnInfo.color} px-4 py-3 text-white flex items-center justify-between`}>
              <div className="flex items-center gap-2"><IconLayoutList size={20}/><span className="font-semibold">{selectedColumnInfo.title}</span><span className="text-sm bg-white/20 px-2 py-1 rounded">{filteredData.length} influencers</span></div>
              <button onClick={clearColumnFilter} className="text-white hover:bg-white/20 px-2 py-1 rounded transition flex items-center gap-1"><IconX size={16}/> Clear filter</button>
            </div>
          )}
          <div style={{overflowX:"auto"}}>
            <table className="w-full text-sm" style={{borderCollapse:"collapse"}}>
              <thead className="bg-gray-50 border-b">
                <tr>
                  <th className="px-3 py-2 text-left font-medium text-gray-600 w-10">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      disabled={filteredData.length===0}
                      aria-label={allVisibleSelected ? "Deselect all visible influencers" : "Select all visible influencers"}
                      className="w-4 h-4 rounded accent-[#1FAE5B] cursor-pointer disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] focus:ring-offset-1"
                    />
                  </th>
                  {["Influencer","Platform","Handle","Location","Followers","Engagement","Niche","Type","Stage"].map(h=><th key={h} className="px-4 py-3 text-left font-medium text-gray-600">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {filteredData.length===0?(
                  <tr><td colSpan={10} className="px-4 py-8 text-center text-gray-500">No influencers found</td></tr>
                ):filteredData.map(inf=>(
                  <tr key={inf.id} style={{ contentVisibility: "auto", containIntrinsicSize: "auto 49px" }} className={`border-t hover:bg-gray-50 cursor-pointer transition ${selectedIds.has(inf.id)?"bg-blue-50/60":""}`} onClick={()=>setSelectedInf(inf)}>
                    <td className="px-3 py-2" onClick={e=>e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIds.has(inf.id)}
                        onChange={()=>toggleRowSelection(inf.id)}
                        aria-label={`Select ${inf.influencer}`}
                        className="w-4 h-4 rounded accent-[#1FAE5B] cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] focus:ring-offset-1"
                      />
                    </td>
                    <td className="px-3 py-2"><div className="flex items-center gap-3">{inf.profileImageUrl?<img src={inf.profileImageUrl} alt="" className="w-8 h-8 rounded-full object-cover flex-shrink-0"/>:<div className={`w-8 h-8 rounded-full flex-shrink-0 ${getAvatarColor(inf.influencer)} bg-opacity-20 flex items-center justify-center text-[#0F6B3E] font-semibold text-xs`}>{inf.influencer.charAt(0).toUpperCase()}</div>}<span className="font-medium">{inf.influencer}</span></div></td>
                    <td className="px-3 py-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 leading-none">
                        <PlatformIcon platform={inf.platform} size={14} className="shrink-0" />
                        <span className="truncate">{getPlatformLabel(inf.platform) || "—"}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2 text-[#0F6B3E] font-medium">@{inf.handle}</td>
                    <td className="px-3 py-2"><div className="flex items-center gap-1"><IconLocation size={14} className="text-gray-400"/>{inf.location||"—"}</div></td>
                    <td className="px-3 py-2">{inf.followers}</td>
                    <td className="px-3 py-2">{inf.engagementRate||"—"}</td>
                    <td className="px-3 py-2"><span className="px-2 py-1 rounded text-xs bg-gray-100 text-gray-700">{inf.niche||"—"}</span></td>
                    <td className="px-3 py-2"><CampaignBadge type={inf.campaignType} collab={inf.collab}/></td>
                    <td className="px-3 py-2 align-middle">
                      <div className="flex items-center" onClick={e=>e.stopPropagation()}>
                        <StageDropdown
                          value={stageView(inf)}
                          options={STAGE_DROPDOWN_OPTIONS}
                          onChange={s=>{void handleStageSelect(inf.id, s as StageView)}}
                          disabled={!canApprove}
                          disabledTitle="Only Owners and Managers can update post status"
                          ariaLabel="Change post tracker stage"
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
    </SubscriptionGate>
  )
}