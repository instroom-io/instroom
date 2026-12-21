"use client"

import { useState, useEffect, useMemo, useRef, useCallback } from "react"
// Tabler, not lucide: the other dashboard pages (post-tracker,
// manage-influencers, table-sheet) all draw their toolbar icons from Tabler.
import { IconFilter, IconDownload, IconFileTypePdf, IconX, IconChevronDown, IconSearch, IconInfoCircle, IconLoader2, IconCheck, IconAlertTriangle } from "@tabler/icons-react"
import { useSession } from "next-auth/react"
import { useRouter, useSearchParams } from "next/navigation"
import { DashboardSkeleton } from "@/components/shared/skeletons"
import { useCachedFetch, fetchCached } from "@/lib/data-cache"
import { toXlsx, downloadBlob, exportStamp, type ExportLine } from "@/lib/analytics-export"
import { DataSyncStatus } from "@/components/data-sync-status"
import { PlatformBadge } from "@/components/shared/platform-icon"
import { HARD_PASS_REASONS, SOFT_PASS_REASONS, OTHER_PASS_REASONS, OTHER_REASON, declineBucket, type DeclineBucket } from "@/lib/decline-reasons"
import { useBrandTaxonomy } from "@/hooks/useBrandTaxonomy"
import { useBrandCapabilities } from "@/hooks/useBrandCapabilities"
import { ShareReportButton, describeShareFilters } from "@/components/analytics/share-report-dialog"
import { REPORT_FOOTER } from "@/lib/report-footer"

// ============================================================
// Types
// ============================================================

interface AnalyticsInfluencer {
  id: string
  platform: string
  /** Influencer.full_name — searchable, same as the Post Tracker toolbar. */
  name: string | null
  instagramHandle: string | null
  niche: string
  location: string
  createdAt: string
  pipelineStatus: string
  /** True only when a real outreach/contact action exists for this influencer. */
  hasOutreach: boolean
  /** True when an outreach log recorded a reply. */
  hasResponse: boolean
  isDeclined: boolean
  /** True only when a decline happened AFTER genuine engagement (In
   *  Conversation or later) — see the API route's own comment on why
   *  pipelineStatus alone ("Rejected") cannot distinguish this. */
  declinedAfterResponse: boolean
  outreachCount: number
  rejectionReason: string | null
  rejectionBucket: DeclineBucket | null
  views: number
  likes: number
  comments: number
  clicks: number
  salesQty: number
  salesAmt: number
  prodCost: number
  feesPaid: number
  commissionPaid: number
  // null = no column exists in the schema for this yet (see the analytics
  // route's DATA-GAPS note). Distinct from false, which would claim a real zero.
  usageRights: boolean | null
  contentSaved: boolean | null
  adCode: boolean | null
  deliveredDaysAgo: number | null
  /** Marked completed in Post Tracker. Optional for older cached payloads. */
  completed?: boolean
}

// ============================================================
// Helper Functions
// ============================================================

const formatNumber = (num: number) => {
  if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M'
  if (num >= 1000) return (num / 1000).toFixed(1) + 'K'
  return num.toString()
}

const formatMoney = (num: number) => {
  return num === 0 ? '$0' : '$' + num.toLocaleString()
}

const formatPercent = (value: number, total: number) => {
  if (total === 0) return '—'
  return Math.round((value / total) * 100) + '%'
}

// ============================================================
// Design tokens — taken from the rest of the app, not invented here
// ------------------------------------------------------------
// Every value below is the one already used by the other dashboard pages, so
// Analytics reads as the same product rather than a lookalike:
//
//   card shell      bg-white border border-gray-200 rounded-xl
//                   — post-tracker, brand-partners, manage-influencers
//   control height  h-9 rounded-lg text-sm            — post-tracker toolbar
//   select          border-gray-200 bg-gray-50 + brand focus ring
//                   — app/dashboard/post-tracker/page.tsx:1228
//   field label     text-xs text-gray-500             — same
//   divider         border-gray-100                   — same
//   brand green     #1FAE5B (mid) · #0F6B3E (deep) · #178a48 (hover)
//
// The green matters most: this page previously used Tailwind's green-600 (#16A34A),
// a visibly different green from the #1FAE5B used everywhere else in Instroom
// and by the charts on this very page.
// ============================================================

/** Card shell: same border, radius and background everywhere. No shadows. */
const CARD = "rounded-xl border border-gray-200 bg-white"
/** Section card padding. KPI tiles use the tighter p-4 on their own. */
const CARD_PAD = "p-4 sm:p-5"
/** Section heading. */
const CARD_TITLE = "text-sm font-semibold text-gray-900"
/** Muted label above a metric. */
const LABEL = "text-[11px] font-medium uppercase tracking-wide text-gray-500"
/** Footnote / helper text — the quietest step on the page. */
const HELP = "text-[11px] leading-relaxed text-gray-400"
/** Every figure on the page aligns in columns. */
const NUM = "tabular-nums"
/** Positive / branded figure. */
const VALUE_BRAND = "text-[#1FAE5B]"
/** Toolbar control geometry, shared by both buttons and every select. */
const CONTROL = "h-9 rounded-lg text-sm"
/**
 * Primary button — geometry, type and interaction only, NO fill.
 *
 * The fill is deliberately left to the caller. Two background utilities on one
 * element do not resolve by the order they appear in `className`; the later CSS
 * rule wins, which is not something this file controls. So a state that needs a
 * different colour picks its whole fill from BTN_FILL below rather than trying
 * to override one from here.
 *
 * Built on CONTROL, so height and radius are the toolbar's. focus-visible, not
 * focus, so a mouse click does not leave a ring behind.
 */
const BTN_PRIMARY =
  `${CONTROL} inline-flex items-center gap-1.5 px-4 font-medium text-white shadow-sm transition-colors ` +
  `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ` +
  `disabled:cursor-not-allowed disabled:opacity-60`

/**
 * The fills BTN_PRIMARY can wear. One entry sets every colour for that state —
 * base, hover, active and focus ring — so no two entries can partially override
 * each other.
 *
 * `active` steps to the brand's deep green (#0F6B3E, the sidebar rail colour)
 * rather than inventing a pressed shade.
 */
const BTN_FILL = {
  brand:
    "bg-[#1FAE5B] hover:bg-[#178a48] active:bg-[#0F6B3E] focus-visible:ring-[#1FAE5B]",
  danger:
    "bg-red-600 hover:bg-red-700 active:bg-red-800 focus-visible:ring-red-500",
} as const

/** Field label above a select. */
const FIELD_LABEL = "text-xs text-gray-500"
/** Select control, matching the post-tracker filter panel exactly. */
const SELECT =
  `${CONTROL} w-full cursor-pointer appearance-none border border-gray-200 bg-gray-50 px-3 pr-8 text-gray-700 focus:outline-none focus:ring-2 focus:ring-[#1FAE5B]`
/** Date input for the Custom range, same box as SELECT. */
const DATE_INPUT =
  `${CONTROL} w-full border border-gray-200 bg-gray-50 px-3 text-gray-700 focus:outline-none focus:ring-2 focus:ring-[#1FAE5B]`

// ============================================================
// UI Components
// ============================================================

const ReasonTooltip = ({ reason }: { reason: string }) => {
  const tips: Record<string, string> = {
    'Fee too low / unpaid': 'Creator treats this as a business — your offer didn\'t meet their rate card or they require payment, not just gifting.',
    'Brief too scripted': 'Your creative brief left no room for the creator\'s own voice. Try giving a key message + full creative freedom.',
    "Won't allow content reuse": 'Creator won\'t let you repurpose their content without extra compensation.',
    'Working with a competitor': 'Creator has an active exclusive deal with a direct competitor.',
    "Product doesn't fit their brand": 'The product feels out of place in their content.',
    'Wrong audience fit': 'The creator\'s followers don\'t match your target customer.',
    'Seen bad reviews about us': 'Creator came across negative reviews about your brand.',
    'Fully booked': 'Content calendar is at capacity. Re-approach next campaign.',
    "Temporarily unavailable / can't shoot": 'Creator is travelling or unavailable. Flag for follow-up.',
    "Can't ship to their location": 'Your product can\'t be delivered to their location.',
    'Ghosted / no longer active': 'Stopped responding after initial contact.',
    'Rate / deadline too tight': 'Pay was below their rate or deadline too rushed.',
    'Others': 'Reason wasn\'t captured or doesn\'t fit any category.',
  }

  return (
    <div className="absolute left-0 top-full mt-1 z-50 hidden group-hover:block bg-gray-900 text-white text-xs rounded-lg p-3 w-64 max-w-[85vw] shadow-lg">
      {tips[reason] || 'No additional context available.'}
    </div>
  )
}

/**
 * KPI info affordance: a 15px Tabler icon (balanced against the 11px uppercase
 * KPI label) with the same dark hover bubble ReasonTooltip uses.
 *
 * Opens ABOVE the icon: a KPI label sits at the top of its card, so a bubble
 * below it would cover the very number it explains. The label's uppercase and
 * letter-spacing are reset inside the bubble, or the copy inherits them and
 * becomes unreadable.
 */
const InfoTip = ({ text }: { text: string }) => (
  <span className="group relative inline-flex shrink-0 cursor-help items-center align-middle">
    <IconInfoCircle size={15} className="text-gray-400 transition-colors group-hover:text-gray-700" aria-hidden />
    <span className="sr-only">{text}</span>
    <span
      role="tooltip"
      className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 hidden w-64 max-w-[min(16rem,78vw)] -translate-x-1/2 rounded-lg bg-gray-900 p-3 text-left text-[11.5px] font-normal normal-case leading-relaxed tracking-normal text-white shadow-lg group-hover:block"
    >
      {text}
    </span>
  </span>
)

/* ── Card shells ──────────────────────────────────────────────────────────
   h-full on both so that any two cards sharing a grid row end up the same
   height without anyone hard-coding one.
   ------------------------------------------------------------------------ */

const SectionCard = ({
  title,
  hint,
  footnote,
  footer,
  className = "",
  children,
}: {
  title: string
  /** Quiet clarifier next to the title — units, formula, "hover for context". */
  hint?: string
  /** Quiet explanatory line pinned under the content. */
  footnote?: string
  /** Structured footer (aligned figures) for when a sentence is too noisy. */
  footer?: React.ReactNode
  className?: string
  children: React.ReactNode
}) => (
  <div className={`${CARD} ${CARD_PAD} flex min-w-0 flex-col ${className}`}>
    <h3 className={`${CARD_TITLE} mb-3.5 flex flex-wrap items-baseline gap-x-2`}>
      {title}
      {hint && <span className="text-[11px] font-normal text-gray-400">{hint}</span>}
    </h3>
    <div className="min-w-0 flex-1">{children}</div>
    {footer && <div className="mt-3 border-t border-gray-100 pt-2.5">{footer}</div>}
    {footnote && <p className={`${HELP} mt-3`}>{footnote}</p>}
  </div>
)

/**
 * Is a displayed figure actually positive?
 *
 * Green means "positive" on this page, but a 0% closing rate or a $0 revenue
 * was still being tinted green — reading as success where there is none.
 * Parses the formatted value ("0%", "$0", "—", "1.4x") back to a number.
 */
const isPositiveValue = (value: string | number): boolean => {
  if (typeof value === "number") return value > 0
  const numeric = parseFloat(String(value).replace(/[^0-9.-]/g, ""))
  return Number.isFinite(numeric) && numeric > 0
}

/** The one empty state on the page: same voice, same weight, everywhere. */
const EmptyState = ({ children }: { children: React.ReactNode }) => (
  <p className={`${HELP} py-1`}>{children}</p>
)

/* ── Metric card ──────────────────────────────────────────────────────────
   Muted label → prominent value → subtle supporting line. The supporting
   line is pushed to the bottom (mt-auto) so values and descriptions line up
   across a row even when one description wraps to two lines.
   ------------------------------------------------------------------------ */
const MetricCard = ({
  label, value, subLabel, isGreen = false, nested = false, info,
}: {
  label: string; value: string | number; subLabel?: string; isGreen?: boolean
  /**
   * What the number means and what it counts. Rendered as the same hover ⓘ the
   * rejection-reason headings use, so the explanation costs no layout space and
   * behaves identically on touch (long-press) as elsewhere on this page.
   */
  info?: string
  /**
   * Drop the card shell. A bordered card inside a bordered card reads as a
   * different component family — these tiles sit inside SectionCards on the
   * Reach and Conversion tabs, so there they are plain rows on the card's own
   * surface, with only the type hierarchy doing the work.
   */
  nested?: boolean
}) => {
  if (nested) {
    return (
      <div className="flex min-w-0 flex-col">
        <div className={`${LABEL} flex items-center gap-1.5`}>
          {label}
          {info && <InfoTip text={info} />}
        </div>
        <div className={`mt-1 text-xl font-semibold leading-none tracking-tight ${NUM} ${isGreen && isPositiveValue(value) ? VALUE_BRAND : 'text-gray-900'}`}>
          {value}
        </div>
        {subLabel && <div className="mt-1 text-xs leading-snug text-gray-500">{subLabel}</div>}
      </div>
    )
  }

  return (
    <div className={`${CARD} flex h-full min-w-0 flex-col p-4`}>
      <div className={`${LABEL} flex items-center gap-1.5`}>
        {label}
        {info && <InfoTip text={info} />}
      </div>
      <div className={`mt-1.5 text-[26px] font-semibold leading-none tracking-tight ${NUM} ${isGreen && isPositiveValue(value) ? VALUE_BRAND : 'text-gray-900'}`}>
        {value}
      </div>
      {subLabel && <div className="mt-auto pt-2 text-xs leading-snug text-gray-500">{subLabel}</div>}
    </div>
  )
}

/* ── Stat tile ────────────────────────────────────────────────────────────
   The compact figure-first tile used across the reach and conversion tabs.
   Replaces four hand-rolled copies of the same markup per tab.
   ------------------------------------------------------------------------ */
const StatTile = ({ value, label, sub }: { value: string | number; label: string; sub?: string }) => (
  <div className={`${CARD} flex h-full min-w-0 flex-col p-4`}>
    <div className={`text-[26px] font-semibold leading-none tracking-tight ${NUM} ${isPositiveValue(value) ? VALUE_BRAND : 'text-gray-900'}`}>{value}</div>
    <div className="mt-1.5 text-xs text-gray-600">{label}</div>
    {sub && <div className="mt-auto pt-2 text-xs leading-snug text-gray-500">{sub}</div>}
  </div>
)

/* ── Funnel step ──────────────────────────────────────────────────────────
   Progression is carried by an index marker and a connector rail down the
   left, so the four stages read as a sequence rather than four unrelated
   bars. The maths is untouched: the bar and the percentage are both
   value ÷ total, exactly as before, and `total` still varies per stage.
   ------------------------------------------------------------------------ */
const FunnelStep = ({
  name, value, total, color, dropOff, index, isLast = false,
}: {
  name: string; value: number; total: number; color: string; dropOff?: string; index: number; isLast?: boolean
}) => {
  const percentage = total === 0 ? 0 : (value / total) * 100

  return (
    <div className="relative flex min-w-0 gap-3">
      {/* Stage number + connector rail. "01" rather than a filled badge: the
          sequence is legible without another coloured shape competing with
          the bars. */}
      <div className="flex flex-col items-center">
        <span className={`w-5 shrink-0 text-right text-[10px] font-semibold leading-5 text-gray-400 ${NUM}`}>
          {String(index).padStart(2, '0')}
        </span>
        {!isLast && <span aria-hidden className="mt-0.5 w-px flex-1 bg-gray-100" />}
      </div>

      <div className={`min-w-0 flex-1 ${isLast ? '' : 'pb-3.5'}`}>
        {/* Label left, then two fixed-width right columns so percentages and
            counts line up vertically down all four stages. */}
        <div className="flex items-baseline gap-3">
          <span className="min-w-0 flex-1 truncate text-sm text-gray-700">{name}</span>
          <span className={`w-10 shrink-0 text-right text-xs text-gray-500 ${NUM}`}>{formatPercent(value, total)}</span>
          <span className={`w-8 shrink-0 text-right text-sm font-semibold text-gray-900 ${NUM}`}>{value}</span>
        </div>
        {/* Track always full width so the four stages read against a common
            scale; fill is neutral grey at zero so an empty stage never shows a
            coloured sliver. Rows are ≤100% by construction now, but Math.min
            keeps a bar inside its track if a future denominator changes. */}
        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${Math.min(percentage, 100)}%`,
              backgroundColor: value === 0 ? '#E5E7EB' : color,
            }}
          />
        </div>
        {/* Drop-off: stated plainly, weighted down. The caret carries the only
            colour so the line reads as information, not as an alarm. */}
        {dropOff && (
          <div className={`mt-1.5 inline-flex items-center gap-1 text-[11px] text-gray-500 ${NUM}`}>
            <span aria-hidden className="text-rose-500">▼</span>
            {dropOff.replace(/^▼\s*/, '')}
          </div>
        )}
      </div>
    </div>
  )
}

/* ── Reason row ───────────────────────────────────────────────────────────
   Reason → bar → count → share. The hard/soft badge that used to sit on
   every row is gone: rows live under a Hard pass / Soft pass heading, so
   repeating it per row was noise. Hover context is unchanged.
   ------------------------------------------------------------------------ */
const ReasonRow = ({ name, count, total, max, color }: { name: string; count: number; total: number; max: number; color: string }) => {
  // Scale against the biggest count on the card, not against this row's own
  // count — the latter made every bar exactly 100% wide.
  const barWidth = max > 0 ? (count / max) * 100 : 0

  return (
    <div className="group relative min-w-0 py-1.5">
      <div className="flex min-w-0 items-baseline gap-3">
        <span className="min-w-0 flex-1 cursor-help truncate text-[13px] text-gray-700">
          {name}
          {/* Same icon as InfoTip, one step smaller to sit inside 13px body
              text. The bubble here is the row's own ReasonTooltip. */}
          <IconInfoCircle size={13} className="ml-1 inline-block align-text-bottom text-gray-400 transition-colors group-hover:text-gray-700" aria-hidden />
        </span>
        <span className={`w-8 shrink-0 text-right text-[13px] font-semibold text-gray-900 ${NUM}`}>{count}</span>
        <span className={`w-9 shrink-0 text-right text-xs text-gray-400 ${NUM}`}>{formatPercent(count, total)}</span>
      </div>
      {/* Bar sits under the row at full width, so counts stay in one column and
          the bars share a scale instead of each being its own little gauge. */}
      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-gray-100">
        <div className="h-full rounded-full" style={{ width: `${barWidth}%`, backgroundColor: color }} />
      </div>
      <ReasonTooltip reason={name} />
    </div>
  )
}

/** Hard pass / Soft pass / Other heading: a colour dot instead of an emoji. */
const ReasonGroupHeading = ({ tone, label, note, total }: { tone: 'hard' | 'soft' | 'other'; label: string; note: string; total: number }) => (
  <div className="mb-1.5 flex items-baseline justify-between gap-3">
    <span className="flex items-center gap-1.5">
      <span className={`h-1.5 w-1.5 rounded-full ${tone === 'hard' ? 'bg-rose-500' : tone === 'soft' ? 'bg-sky-500' : 'bg-gray-400'}`} />
      <span className={`text-[11px] font-semibold uppercase tracking-wide ${tone === 'hard' ? 'text-rose-700' : tone === 'soft' ? 'text-sky-700' : 'text-gray-600'}`}>
        {label}
      </span>
      {/* The explanatory clause moves to a title attribute: it was the single
          noisiest element in the card and it repeats twice. */}
      <InfoTip text={note} />
    </span>
    <span className={`text-xs text-gray-500 ${NUM}`}>{total}</span>
  </div>
)

const PlatformRow = ({ platform, posted, received, color, iconBg }: { platform: string; posted: number; received: number; color: string; iconBg: string }) => {
  const rate = received === 0 ? 0 : (posted / received) * 100

  return (
    <div className="mb-3 min-w-0 last:mb-0">
      <div className="flex min-w-0 items-center gap-2">
        <PlatformBadge platform={platform} size={24} tint={iconBg} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-900">{platform}</span>
        <span className={`shrink-0 text-[11px] text-gray-500 ${NUM}`}>{posted} posted / {received} received</span>
        <span className={`w-10 shrink-0 text-right text-sm font-semibold text-[#1FAE5B] ${NUM}`}>{Math.round(rate)}%</span>
      </div>
      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
        <div className="h-full rounded-full" style={{ width: `${rate}%`, backgroundColor: color }} />
      </div>
    </div>
  )
}

const EMVRow = ({ platform, views, emv, maxEmv, color, iconBg, rate }: { platform: string; views: number; emv: number; maxEmv: number; color: string; iconBg: string; rate: number }) => {
  // Relative to the highest-EMV platform, so the three bars are comparable.
  // Previously each was divided by itself and all three rendered full width.
  const percentage = maxEmv > 0 ? (emv / maxEmv) * 100 : 0

  return (
    <div className="mb-3 flex min-w-0 items-center gap-2.5 last:mb-0">
      <PlatformBadge platform={platform} size={24} tint={iconBg} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm font-medium text-gray-900">{platform}</span>
          <span className={`shrink-0 text-[11px] text-gray-500 ${NUM}`}>${rate}/1k views</span>
        </div>
        <div className={`mt-0.5 text-[11px] text-gray-500 ${NUM}`}>{formatNumber(views)} views</div>
        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
          <div className="h-full rounded-full" style={{ width: `${percentage}%`, backgroundColor: color }} />
        </div>
      </div>
      <div className={`w-[70px] shrink-0 text-right text-sm font-semibold text-[#1FAE5B] ${NUM}`}>${emv.toLocaleString()}</div>
    </div>
  )
}

const PipelineItem = ({ status, count, total, color, agingData }: { status: string; count: number; total: number; color: string; agingData?: any[] }) => {
  const percentage = total === 0 ? 0 : (count / total) * 100

  return (
    <div className="mb-2 min-w-0 last:mb-0">
      <div className="flex min-w-0 items-center gap-2.5 rounded-lg bg-gray-50 px-2.5 py-2">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
        <span className="min-w-0 flex-1 truncate text-sm text-gray-600">{status}</span>
        <span className={`shrink-0 text-sm font-semibold text-gray-900 ${NUM}`}>{count}</span>
        <span className={`w-10 shrink-0 text-right text-[11px] text-gray-400 ${NUM}`}>{Math.round(percentage)}%</span>
      </div>
      {agingData && agingData.length > 0 && (
        <div className="mt-1 ml-5 space-y-1">
          {agingData.map((item, idx) => (
            <div key={idx} className="flex min-w-0 items-center gap-2.5 rounded-md px-2.5 py-1.5">
              <span className="min-w-0 flex-1 truncate text-[11px] text-gray-500">{item.label}</span>
              <div className="hidden h-1 w-16 shrink-0 overflow-hidden rounded-full bg-gray-100 sm:block">
                <div className="h-full rounded-full" style={{ width: `${item.percentage}%`, backgroundColor: item.color }} />
              </div>
              <span className={`w-8 shrink-0 text-right text-[11px] font-semibold text-gray-900 ${NUM}`}>{item.count}</span>
              <span className={`w-9 shrink-0 text-right text-[11px] text-gray-400 ${NUM}`}>{item.percent}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/* ── Tab ──────────────────────────────────────────────────────────────────
   The underline is the button's own bottom border, so it is always exactly
   as wide as the tab it belongs to.
   ------------------------------------------------------------------------ */
const Tab = ({ label, isActive, onClick }: { label: string; isActive: boolean; onClick: () => void }) => {
  return (
    <button
      onClick={onClick}
      role="tab"
      aria-selected={isActive}
      className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition-colors ${
        isActive
          ? 'border-[#1FAE5B] font-semibold text-[#0F6B3E]'
          : 'border-transparent font-medium text-gray-500 hover:border-gray-200 hover:text-gray-900'
      }`}
    >
      {label}
    </button>
  )
}

const InlineFilterPanel = ({
  isOpen,
  filters,
  onFilterChange,
  platformOptions,
  dateOptions,
  nicheOptions,
  locationOptions,
  onReset,
  hasActiveFilters,
  onCancel,
  onApply,
}: {
  isOpen: boolean;
  filters: any;
  onFilterChange: (key: string, value: string) => void;
  platformOptions: any[];
  dateOptions: any[];
  nicheOptions: any[];
  locationOptions: any[];
  onReset: () => void;
  hasActiveFilters: boolean;
  onCancel: () => void;
  onApply: () => void;
}) => {
  if (!isOpen) return null

  return (
    <div className="animate-slideIn">
      {/* Same panel as the Pipeline / Post Tracker / Brand Partners filters:
          chip groups first, dropdowns in one row, Cancel + Apply footer. */}
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-xs font-bold uppercase tracking-wide text-gray-800">Filter by</span>
        {hasActiveFilters && (
          <button
            onClick={onReset}
            className="flex items-center gap-1 text-xs text-gray-400 transition hover:text-red-500"
          >
            <IconX size={12} /> Clear all
          </button>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <FilterChips label="Platform" value={filters.platform} options={platformOptions}
          onChange={(v) => onFilterChange('platform', v)} colorClass="bg-blue-50 text-blue-700 border-blue-200" />
        <div className="border-t border-gray-100" />
        <div className="flex flex-col gap-2">
          <FilterChips label="Date range" value={filters.dateRange} options={dateOptions}
            onChange={(v) => onFilterChange('dateRange', v)} colorClass="bg-purple-50 text-purple-700 border-purple-200" />
          {filters.dateRange === 'custom' && (
            <div className="grid grid-cols-2 gap-x-3">
              <div className="flex min-w-0 flex-col gap-1">
                <label className={FIELD_LABEL}>From</label>
                <input type="date" value={filters.dateFrom} max={filters.dateTo || undefined}
                  onChange={(e) => onFilterChange('dateFrom', e.target.value)} className={DATE_INPUT} aria-label="From date" />
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <label className={FIELD_LABEL}>To</label>
                <input type="date" value={filters.dateTo} min={filters.dateFrom || undefined}
                  onChange={(e) => onFilterChange('dateTo', e.target.value)} className={DATE_INPUT} aria-label="To date" />
              </div>
            </div>
          )}
        </div>
        <div className="border-t border-gray-100" />
        <div className="grid grid-cols-2 gap-x-3 gap-y-3">
          <FilterField label="Niche" value={filters.niche} options={nicheOptions} onChange={(v) => onFilterChange('niche', v)} />
          <FilterField label="Location" value={filters.location} options={locationOptions} onChange={(v) => onFilterChange('location', v)} />
        </div>
      </div>

      <div className="mt-3 flex items-center justify-end gap-2 border-t border-gray-100 pt-3">
        <button onClick={onCancel}
          className="rounded-lg border border-gray-200 px-5 py-1.5 text-sm font-medium text-gray-600 transition hover:border-gray-300">
          Cancel
        </button>
        <button onClick={onApply}
          className="rounded-lg bg-[#1FAE5B] px-5 py-1.5 text-sm font-medium text-white transition hover:bg-[#178a48]">
          Apply
        </button>
      </div>
    </div>
  )
}

/** Single-select chip row — the chip styling the other filter panels use. */
const FilterChips = ({
  label, value, options, onChange, colorClass,
}: {
  label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; colorClass: string
}) => (
  <div className="flex flex-col gap-2">
    <label className="text-xs font-medium text-gray-600">{label}</label>
    <div className="flex flex-wrap gap-1.5">
      {options.map(opt => {
        const isSelected = value === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={isSelected}
            className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-all focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] focus:ring-offset-1 ${
              isSelected ? `${colorClass} border-transparent` : 'border-gray-200 bg-gray-50 text-gray-500 hover:border-gray-300 hover:bg-gray-100'
            }`}
          >
            {isSelected && <span className="mr-1 text-[9px]">✓</span>}
            {opt.label}
          </button>
        )
      })}
    </div>
  </div>
)

/**
 * One labelled select. `appearance-none` strips the OS dropdown arrow, so the
 * chevron is drawn explicitly — that is what keeps the control identical
 * across browsers and matching the rest of the app.
 */
const FilterField = ({
  label, value, options, onChange,
}: {
  label: string; value: string; options: any[]; onChange: (value: string) => void
}) => (
  <div className="flex min-w-0 flex-col gap-1">
    <label className={FIELD_LABEL}>{label}</label>
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={SELECT} aria-label={label}>
        {options.map(opt => (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ))}
      </select>
      <IconChevronDown
        size={14}
        aria-hidden
        className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400"
      />
    </div>
  </div>
)

const DonutChart = ({ segments, centerLabel, centerSub, size = 130 }: { segments: { label: string; value: number; color: string }[]; centerLabel: string | number; centerSub: string; size?: number }) => {
  const total = segments.reduce((a, s) => a + s.value, 0)
  if (total === 0) {
    return <div className="flex h-[130px] items-center justify-center"><EmptyState>No data for the current filter.</EmptyState></div>
  }

  const r = 44, cx = size / 2, cy = size / 2, stroke = 18
  let paths = '', offset = 0
  const circ = 2 * Math.PI * r

  segments.forEach(s => {
    if (s.value === 0) return
    const frac = s.value / total
    const dash = frac * circ
    const gap = circ - dash
    paths += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.color}" stroke-width="${stroke}" stroke-dasharray="${dash.toFixed(2)} ${gap.toFixed(2)}" stroke-dashoffset="${(-offset * circ).toFixed(2)}" stroke-linecap="butt" transform="rotate(-90 ${cx} ${cy})"/>`
    offset += frac
  })

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-4">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="#f0f0ee" strokeWidth={stroke} />
        <g dangerouslySetInnerHTML={{ __html: paths }} />
        <text x={cx} y={cy - 5} textAnchor="middle" fontSize="14" fontWeight="700" fill="#1E1E1E" fontFamily="Inter, sans-serif">{centerLabel}</text>
        <text x={cx} y={cy + 10} textAnchor="middle" fontSize="9" fill="#888" fontFamily="Inter, sans-serif">{centerSub}</text>
      </svg>
      {/* min-w-[240px]: below that the legend wraps under the chart and takes the
          card's full width, rather than truncating its longest label. */}
      <div className="flex min-w-[240px] flex-1 flex-col gap-1.5">
        {segments.map(s => (
          <div key={s.label} className="flex min-w-0 items-center gap-2">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
            <span className="min-w-0 flex-1 truncate text-xs text-gray-600">{s.label}</span>
            <span className={`w-8 shrink-0 text-right text-xs font-semibold text-gray-900 ${NUM}`}>{s.value}</span>
            <span className={`w-9 shrink-0 text-right text-[11px] text-gray-400 ${NUM}`}>{formatPercent(s.value, total)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ============================================================
// Main Analytics Component
// ============================================================

export type SharedReport = {
  token: string
  brandName: string
  filters: { platform: string; niche: string; location: string; dateRange: string; dateFrom: string; dateTo: string }
  showFooter: boolean
}

export function AnalyticsView({ shared }: { shared?: SharedReport } = {}) {
  const { data: session, status } = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()
  const brandId = shared ? null : searchParams.get("brandId")
  const { canManageColumns: canShare } = useBrandCapabilities(brandId)
  // The brand's own niches / locations — the lists added in the Influencers List.
  const { niches: brandNiches, locations: brandLocations } = useBrandTaxonomy(brandId)

  const [activeTab, setActiveTab] = useState(0)
  const [filters, setFilters] = useState(shared?.filters ?? {
    platform: "all",
    niche: "all",
    location: "all",
    dateRange: "all",
    dateFrom: "",
    dateTo: "",
  })
  const [showFilters, setShowFilters] = useState(false)
  // Filters apply live; Cancel restores what was set when the panel opened.
  const filterSnapshot = useRef<typeof filters | null>(null)
  const toggleFilters = () => {
    if (!showFilters) filterSnapshot.current = filters
    setShowFilters(!showFilters)
  }
  const cancelFilters = () => {
    if (filterSnapshot.current) setFilters(filterSnapshot.current)
    setShowFilters(false)
  }
  const [search, setSearch] = useState("")
  const filterContainerRef = useRef<HTMLDivElement>(null)

  // Close the filter popover on an outside click — the behaviour the other
  // toolbars have, and what filterContainerRef was always declared for.
  useEffect(() => {
    if (!showFilters) return
    const onPointerDown = (event: MouseEvent) => {
      if (!filterContainerRef.current?.contains(event.target as Node)) setShowFilters(false)
    }
    document.addEventListener("mousedown", onPointerDown)
    return () => document.removeEventListener("mousedown", onPointerDown)
  }, [showFilters])

  // Redirect if not authenticated
  useEffect(() => {
    if (status === "unauthenticated" && !shared) {
      router.push("/auth/signin")
    }
  }, [status, router, shared])

  // Fetch analytics data. Each filter combination is its own cache entry, so
  // switching back to a combination already loaded (or returning to this page)
  // renders instantly and only revalidates in the background.
  const analyticsQuery = useMemo(
    () =>
      shared ? new URLSearchParams({ share: shared.token }).toString() : new URLSearchParams({
        brandId: brandId ?? "",
        platform: filters.platform,
        niche: filters.niche,
        location: filters.location,
        dateRange: filters.dateRange,
        // Only sent for Custom, so every preset keeps its existing cache key.
        ...(filters.dateRange === "custom" ? { dateFrom: filters.dateFrom, dateTo: filters.dateTo } : {}),
      }).toString(),
    [shared, brandId, filters.platform, filters.niche, filters.location, filters.dateRange, filters.dateFrom, filters.dateTo]
  )

  const [revoked, setRevoked] = useState(false)
  const fetchAnalytics = useCallback(async () => {
    const response = await fetch(`/api/analytics?${analyticsQuery}`)
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      if (errorData.revoked) setRevoked(true)
      throw new Error(errorData.error || `HTTP ${response.status}`)
    }
    const result = await response.json()
    return (result.data ?? []) as AnalyticsInfluencer[]
  }, [analyticsQuery])

  const {
    data: influencerData,
    error,
    isLoading,
    refetch,
  } = useCachedFetch<AnalyticsInfluencer[]>(
    shared || (session?.user?.id && brandId) ? `/api/analytics?${analyticsQuery}` : null,
    fetchAnalytics
  )
  // Shared reports stay live while open.
  useEffect(() => {
    if (!shared) return
    const timer = setInterval(() => { void refetch() }, 60_000)
    return () => clearInterval(timer)
  }, [shared, refetch])

  const influencers = useMemo(() => influencerData ?? [], [influencerData])

  const handleFilterChange = (key: string, value: string) => {
    setFilters(prev => ({ ...prev, [key]: value }))
  }

  const resetFilters = () => {
    setFilters({
      platform: "all",
      niche: "all",
      location: "all",
      dateRange: "all",
      dateFrom: "",
      dateTo: "",
    })
  }

  // Custom reads as its actual dates in exports, not the bare word "custom".
  const dateRangeLabel = filters.dateRange === "custom"
    ? `${filters.dateFrom || "…"} to ${filters.dateTo || "…"}`
    : filters.dateRange

  const hasActiveFilters = filters.platform !== "all" || filters.niche !== "all" || filters.location !== "all" || filters.dateRange !== "all"
  // Presentation only — how many of the four filters are narrowed, for the
  // count pill on the Filters button (the pattern used in post-tracker).
  const activeFilterCount = [filters.platform, filters.niche, filters.location, filters.dateRange]
    .filter(v => v !== "all").length

  /**
   * Name/handle search, applied to the server-filtered dataset.
   *
   * This is the ONLY place search is applied, and it happens upstream of
   * calculateMetrics — so every KPI, funnel stage, rejection breakdown,
   * platform row, EMV figure and donut on every tab is computed from the
   * matching subset. Matching mirrors the Post Tracker's search exactly
   * (name OR handle, case-insensitive substring).
   */
  const visibleInfluencers = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return influencers
    return influencers.filter(i =>
      (i.name ?? "").toLowerCase().includes(q) ||
      (i.instagramHandle ?? "").toLowerCase().includes(q)
    )
  }, [influencers, search])

  /**
   * The analytics data source: only influencers with an actual outreach/contact
   * record. Influencers that were merely imported, approved or listed are not
   * campaign activity and would otherwise inflate Total Outreach to the size of
   * the whole influencer list.
   */
  const outreachInfluencers = useMemo(
    () => visibleInfluencers.filter(i => i.hasOutreach),
    [visibleInfluencers]
  )

  /** Same set ignoring the search box, so the toolbar can show "N of M". */
  const totalOutreachInfluencers = useMemo(
    () => influencers.filter(i => i.hasOutreach).length,
    [influencers]
  )

  // Calculate metrics from real data
  const calculateMetrics = () => {
    // Every analytics section below is computed from ACTUAL outreach activity.
    const dataToUse = outreachInfluencers

    // ── Funnel stages are CUMULATIVE ────────────────────────────────────────
    // pipelineStatus is a mutually-exclusive CURRENT state, so an influencer who
    // has already Posted is not sitting in "In Conversation" any more. The old
    // definitions mixed the two ideas: `responded` counted only the two earliest
    // states while `closed` counted the four later ones, so closed/responded
    // could exceed 100% (2 closed ÷ 1 responded = 200%) and "not interested"
    // was divided by `responded` instead of everyone reached (150%).
    //
    // A funnel stage must count everyone who reached it OR PASSED THROUGH it:
    //   responded ⊇ closed, so closing rate can no longer exceed 100% by
    //   construction — no clamping involved.
    // Outreach and Responded are both ranges over derivePipelineStatus's own
    // funnel order — the same source of truth the Pipeline board renders from —
    // NOT a second, independently-chosen list:
    //
    //   For Outreach < Contacted < In Conversation < Deal Agreed/For Order Creation
    //
    // with Not Interested as a terminal exit reachable only after contact, so it
    // sits inside BOTH ranges below (declining is something that only happens
    // after the influencer was reached, and — for Responded specifically — after
    // they were reached AND something came back, since a decline is itself a
    // reply).
    //
    //   Outreach  = Contacted through Not Interested   (excludes only "For Outreach")
    //   Responded = In Conversation through Not Interested (excludes "For Outreach" AND "Contacted")
    //
    // "Contacted" (resolveAnalyticsStatus: "Reached Out") used to be INSIDE
    // Responded, which counted an influencer as having responded the moment they
    // were merely reached out to — the reported bug: 4 at Contacted, 3 of whom
    // had progressed further, showed Responded = 4 instead of 3. It is written
    // here in resolveAnalyticsStatus's vocabulary because that is what
    // `pipelineStatus` already holds per row (it wraps derivePipelineStatus, see
    // the route) and the post-order stages (In Transit, Posted, …) only exist in
    // that extended vocabulary — but the range boundaries are
    // derivePipelineStatus's, not a separately invented list.
    // Closed = Deal Agreed plus EVERY Post Tracker column, so the Closed
    // collaborations count equals the number of influencers in the Post
    // Tracker. "Delivery Problem" is its Issues column and "Late" / "Lost" its
    // No post column — both only reachable after a deal was agreed, so both
    // sit inside Responded too.
    const RESPONDED_OR_BEYOND = ["In Conversation", "Onboarded", "In Transit", "Content Pending", "Posted", "UGC", "Delivery Problem", "Late", "Lost", "Rejected"]
    // Closed stays a strict SUBSET of responded. "Onboarded" is what Deal
    // Agreed / For Order Creation resolve to.
    const CLOSED_OR_BEYOND    = ["Onboarded", "In Transit", "Content Pending", "Posted", "UGC", "Delivery Problem", "Late", "Lost"]

    const totalOutreach = dataToUse.length
    // Responded = anyone whose resolved pipeline stage is In Conversation or
    // beyond, INCLUDING Not Interested — a decline is itself a reply, so it
    // belongs inside the umbrella like every other post-outreach outcome.
    //
    // This used to also require `declinedAfterResponse` before counting a
    // "Rejected" row here, on the theory that a decline straight out of a
    // merely-Contacted row (one that never actually answered) shouldn't count
    // as a response. That distinction cannot be made from real data: both the
    // client (usePipelineData.ts) and the server
    // (pipeline/[brandInfluencerId]/route.ts) unconditionally reset `stage: 0`
    // and `contact_status: "not_interested"` on EVERY decline, with no
    // exception — so the "was this In Conversation before declining?" question
    // `declinedAfterResponse` tried to answer is unanswerable after the fact,
    // and the flag was never true for any real row (confirmed: it hid all 3 of
    // a brand's real declines from both Responded and Not Interested). Every
    // decline now counts, matching how every other member of
    // RESPONDED_OR_BEYOND is already counted unconditionally.
    const responded = dataToUse.filter(i => RESPONDED_OR_BEYOND.includes(i.pipelineStatus)).length
    const closed = dataToUse.filter(i => CLOSED_OR_BEYOND.includes(i.pipelineStatus)).length
    // A subset of `responded` by construction: "Rejected" is one of the
    // literal entries in RESPONDED_OR_BEYOND above, so every row counted here
    // is already counted there.
    const notInterested = dataToUse.filter(i => i.pipelineStatus === "Rejected").length
    // Closed collaborations marked completed in Post Tracker — a subset of
    // `closed`, since only a Posted row can be completed.
    const completed = dataToUse.filter(i => i.completed === true).length
    const responseRate = totalOutreach > 0 ? (responded / totalOutreach) * 100 : 0
    const closingRate = responded > 0 ? (closed / responded) * 100 : 0

    // Hard/Soft/Other pass breakdown
    // Straight from the shared decline vocabulary the Pipeline board and the
    // Influencer List both write (lib/decline-reasons.ts), so a reason added
    // there is bucketed here without a second list to keep in step.
    //
    // "Others" moved out of Hard pass into its own category: it says nothing
    // about whether the influencer can be approached again, so counting it as
    // a hard pass overstated the "do not contact" total by every
    // miscellaneous decline. It still absorbs anything unrecognised — a legacy
    // free-text note from the old Influencer List modal lands here too.
    const hardPassReasons  = HARD_PASS_REASONS
    const softPassReasons  = SOFT_PASS_REASONS
    const otherPassReasons = OTHER_PASS_REASONS

    const reasonsBreakdown: Record<string, number> = {}
    const allReasons = [...hardPassReasons, ...softPassReasons, ...otherPassReasons]
    allReasons.forEach(r => { reasonsBreakdown[r] = 0 })

    // One reason per declined creator (INS-051): the same rows the funnel
    // counts as Not interested, so the reasons always add up to the declines
    // and no share can pass 100%. A decline with no recognised reason (none
    // picked, or a legacy free-text note) counts once under Others.
    dataToUse.filter(i => i.pipelineStatus === "Rejected").forEach(i => {
      const reason = i.rejectionReason && allReasons.includes(i.rejectionReason) ? i.rejectionReason : OTHER_REASON
      reasonsBreakdown[reason] = (reasonsBreakdown[reason] || 0) + 1
    })

    const hardTotal  = hardPassReasons.reduce((sum, r) => sum + (reasonsBreakdown[r] || 0), 0)
    const softTotal  = softPassReasons.reduce((sum, r) => sum + (reasonsBreakdown[r] || 0), 0)
    const otherTotal = otherPassReasons.reduce((sum, r) => sum + (reasonsBreakdown[r] || 0), 0)

    const noOrderYet = dataToUse.filter(i => i.pipelineStatus === "Prospect" || i.pipelineStatus === "Reached Out").length
    const inTransit = dataToUse.filter(i => i.pipelineStatus === "In Transit").length
    const deliveryProblem = dataToUse.filter(i => i.pipelineStatus === "Delivery Problem").length
    // Awaiting post = Delivered plus No post · Late: still expected, so a late
    // post moves it to Posted without changing the loss count. Only
    // No post · Lost (90+ days, set by the 90-day rule) is a loss (INS-015).
    const isAwaitingPost = (s: string) => s === "Content Pending" || s === "Late"
    const noPost = dataToUse.filter(i => isAwaitingPost(i.pipelineStatus)).length
    const lost = dataToUse.filter(i => i.pipelineStatus === "Lost").length
    const posted = dataToUse.filter(i => i.pipelineStatus === "Posted").length
    // Plain UGC: outside post rate.
    const ugcDeals = dataToUse.filter(i => i.pipelineStatus === "UGC").length
    const closedCollaborations = closed
    const receivedProduct = noPost + posted + lost
    const postRate = receivedProduct > 0 ? (posted / receivedProduct) * 100 : 0

    const platformStats = {
      Instagram: { posted: 0, received: 0, views: 0, likes: 0, comments: 0 },
      TikTok: { posted: 0, received: 0, views: 0, likes: 0, comments: 0 },
      YouTube: { posted: 0, received: 0, views: 0, likes: 0, comments: 0 }
    }

    dataToUse.forEach(i => {
      const platform = i.platform
      if (platform === 'Instagram' || platform === 'TikTok' || platform === 'YouTube') {
        const p = platform as keyof typeof platformStats
        if (i.pipelineStatus === 'Posted') {
          platformStats[p].posted++
          platformStats[p].views += i.views || 0
          platformStats[p].likes += i.likes || 0
          platformStats[p].comments += i.comments || 0
        }
        if (i.pipelineStatus === 'Posted' || isAwaitingPost(i.pipelineStatus) || i.pipelineStatus === 'Lost') {
          platformStats[p].received++
        }
      }
    })

    const emvRates = { Instagram: 10, TikTok: 6, YouTube: 18 }
    const totalViews = Object.values(platformStats).reduce((sum, p) => sum + p.views, 0)
    const totalLikes = Object.values(platformStats).reduce((sum, p) => sum + p.likes, 0)
    const totalComments = Object.values(platformStats).reduce((sum, p) => sum + p.comments, 0)
    const engagementRate = totalViews > 0 ? ((totalLikes + totalComments) / totalViews) * 100 : 0

    const platformEMV = {
      Instagram: (platformStats.Instagram.views / 1000) * emvRates.Instagram,
      TikTok: (platformStats.TikTok.views / 1000) * emvRates.TikTok,
      YouTube: (platformStats.YouTube.views / 1000) * emvRates.YouTube
    }
    const totalEMV = Object.values(platformEMV).reduce((sum, v) => sum + v, 0)

    const totalClicks = dataToUse.reduce((sum, i) => sum + (i.clicks || 0), 0)
    const totalSalesQty = dataToUse.reduce((sum, i) => sum + (i.salesQty || 0), 0)
    const totalRevenue = dataToUse.reduce((sum, i) => sum + (i.salesAmt || 0), 0)
    const conversionRate = totalClicks > 0 ? (totalSalesQty / totalClicks) * 100 : 0
    const aov = totalSalesQty > 0 ? totalRevenue / totalSalesQty : 0
    const postedRevenue = dataToUse.reduce((sum, i) => sum + (i.pipelineStatus === "Posted" ? (i.salesAmt || 0) : 0), 0)
    const avgSalePerInfluencer = posted > 0 ? postedRevenue / posted : 0
    const influencersWithSales = dataToUse.filter(i => i.pipelineStatus === "Posted" && (i.salesQty || 0) > 0).length
    const totalProductCost = dataToUse.reduce((sum, i) => sum + (i.prodCost || 0), 0)

    // Recorded spend only (see resolveFees, resolveCommission, productCostFromDetails).
    const totalFeesPaid = dataToUse.reduce((sum, i) => sum + (i.feesPaid || 0), 0)
    const totalCommPaid = dataToUse.reduce((sum, i) => sum + (i.commissionPaid || 0), 0)
    const totalSpend = totalProductCost + totalFeesPaid + totalCommPaid
    const roas = totalSpend > 0 ? (totalRevenue / totalSpend).toFixed(2) : '—'
    const roi = totalSpend > 0 ? ((totalRevenue - totalSpend) / totalSpend * 100).toFixed(1) + '%' : '—'
    const profit = totalRevenue - totalSpend

    // null = not tracked (no column yet).
    const ugcTracked = dataToUse.some(i => i.usageRights !== null || i.contentSaved !== null)
    const adCodesTracked = dataToUse.some(i => i.adCode !== null)
    const usageRights = dataToUse.filter(i => i.usageRights === true).length
    const contentSaved = dataToUse.filter(i => i.contentSaved === true).length
    const adCodesGiven = dataToUse.filter(i => i.pipelineStatus === "Posted" && i.adCode === true).length

    // Aging data for Awaiting post
    const noPostItems = dataToUse.filter(i => isAwaitingPost(i.pipelineStatus) && i.deliveredDaysAgo)
    // Every bucket previously reported percentage: 25 and percent: "—", i.e. four
    // identical bars regardless of the data. Both are now derived from the counts.
    const agingBuckets = [
      { label: "≤ 7 days",   color: "#1FAE5B", count: noPostItems.filter(i => i.deliveredDaysAgo! <= 7).length },
      { label: "8–14 days",  color: "#F4B740", count: noPostItems.filter(i => i.deliveredDaysAgo! > 7  && i.deliveredDaysAgo! <= 14).length },
      { label: "15–30 days", color: "#E24B4A", count: noPostItems.filter(i => i.deliveredDaysAgo! > 14 && i.deliveredDaysAgo! <= 30).length },
      { label: "30+ days",   color: "#A32D2D", count: noPostItems.filter(i => i.deliveredDaysAgo! > 30).length },
    ]
    const agingTotal = agingBuckets.reduce((sum, b) => sum + b.count, 0)
    const agingData = agingBuckets.map(b => ({
      ...b,
      percent: formatPercent(b.count, agingTotal),
      percentage: agingTotal === 0 ? 0 : (b.count / agingTotal) * 100,
    }))

    return {
      totalOutreach, responded, closed, completed, notInterested, responseRate, closingRate,
      reasonsBreakdown, hardTotal, softTotal, otherTotal, noOrderYet, inTransit, deliveryProblem,
      noPost, lost, posted, ugcDeals, closedCollaborations, receivedProduct, postRate, platformStats,
      platformEMV, totalViews, totalLikes, totalComments, engagementRate, totalEMV,
      totalClicks, totalSalesQty, totalRevenue, conversionRate, aov, avgSalePerInfluencer,
      influencersWithSales, totalProductCost, totalFeesPaid, totalCommPaid, totalSpend,
      ugcTracked, adCodesTracked,
      roas, roi, profit, usageRights, contentSaved, adCodesGiven, agingData
    }
  }

  const metrics = calculateMetrics()

  // `bg` is the tint behind the platform logo, `color` the progress-bar fill.
  // The logo itself comes from <PlatformBadge>, which owns the brand marks —
  // there is no icon to configure here any more.
  const platformConfig = {
    Instagram: { bg: "#fce4ec", color: "#1FAE5B" },
    TikTok: { bg: "#e8f5e9", color: "#222" },
    YouTube: { bg: "#ffebee", color: "#E24B4A" }
  }

  const reasonColors: Record<string, string> = {
    'Fee too low / unpaid': '#E24B4A', 'Brief too scripted': '#E8724A', "Won't allow content reuse": '#F4A240',
    'Working with a competitor': '#C97B3A', "Product doesn't fit their brand": '#888780', 'Wrong audience fit': '#6B7F7A',
    'Seen bad reviews about us': '#A32D2D', 'Fully booked': '#2C8EC4', "Temporarily unavailable / can't shoot": '#5BAFD4',
    "Can't ship to their location": '#7DC4E4', 'Ghosted / no longer active': '#B4B2A9', 'Rate / deadline too tight': '#F4B740',
    'Others': '#D3D1C7'
  }

  /**
   * Export every analytics section, for the dataset the toolbar is showing.
   *
   * Reads `metrics` — the same object the cards render from — so there is no
   * second copy of any calculation here and the file can never disagree with
   * the screen. `metrics` is derived from `visibleInfluencers`, which already
   * has the server-side filters and the name/handle search applied, so the
   * export matches the user's current selection by construction.
   *
   * The sections mirror the tabs: Campaign Summary, Post Summary, Post Reach &
   * Impression, Conversion & UGC, then the per-influencer detail rows.
   */
  /**
   * Export state, for the button's own feedback.
   *
   * Building the CSV is synchronous, so on a small brand this passes through
   * "working" in a frame. It still exists for two reasons: on a large brand the
   * string building is long enough to be felt, and a failure has to be visible
   * rather than a click that appears to do nothing.
   */
  const [exportState, setExportState] = useState<"idle" | "working" | "done" | "error">("idle")
  const exportResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => { if (exportResetTimer.current) clearTimeout(exportResetTimer.current) }, [])

  /** Show an outcome, then fall back to idle. */
  const settleExport = (next: "done" | "error") => {
    setExportState(next)
    if (exportResetTimer.current) clearTimeout(exportResetTimer.current)
    exportResetTimer.current = setTimeout(() => setExportState("idle"), 2500)
  }

  const exportCSV = async () => {
    if (exportState === "working") return
    setExportState("working")
    try {
      // Awaited: writing a real .xlsx is asynchronous (it is a ZIP), so without
      // this the button would report "done" before the file existed and a
      // failure would escape the catch below entirely.
      await buildAndDownloadCSV()
      settleExport("done")
    } catch (err) {
      // Not swallowed: the button turns red and says so. Logged too, since the
      // cause here would be a serialisation or DOM failure worth seeing.
      console.error("[analytics] export failed:", err)
      settleExport("error")
    }
  }

  /** The export itself, unchanged in what it writes. */
  const buildAndDownloadCSV = async () => {
    const pctOf = (value: number, total: number) => formatPercent(value, total)
    const untracked = 'Not tracked'

    // One tagged model, two renderers (lib/analytics-export.ts): the styled
    // workbook and the plain CSV read the SAME lines, so a section can never
    // exist in one and be missing from the other.
    const lines: ExportLine[] = []
    const section = (title: string) => { lines.push({ kind: 'section', title }) }
    const header = (...cells: (string | number)[]) => { lines.push({ kind: 'header', cells }) }
    const row = (...cells: (string | number)[]) => { lines.push({ kind: 'row', cells }) }
    const cards = () => { lines.push({ kind: 'cards' }) }
    const card = (label: string, value: string | number, note?: string) => {
      lines.push({ kind: 'card', label, value, note })
    }

    // ── Context: what this file is a snapshot of ────────────────────────────
    section('EXPORT CONTEXT')
    row('Generated', new Date().toISOString())
    row('Brand ID', brandId ?? '')
    row('Search', search.trim() || '(none)')
    row('Platform filter', filters.platform)
    row('Date range filter', dateRangeLabel)
    row('Niche filter', filters.niche)
    row('Location filter', filters.location)
    row('Influencers in scope', metrics.totalOutreach)

    // ── Campaign Summary ───────────────────────────────────────────────────
    // The five numbers the report is about, read first as cards. They still
    // appear in CAMPAIGN SUMMARY below with their basis, so nothing here
    // replaces a tabular row -- this is presentation, not new data.
    section('AT A GLANCE')
    cards()
    card('Total outreach', metrics.totalOutreach, 'influencers contacted')
    card('Responded', metrics.responded, `of ${metrics.totalOutreach} reached`)
    card('Response rate', `${Math.round(metrics.responseRate)}%`, 'responded / reached')
    card('Closed', metrics.closed, 'agreed to work')
    card('Closing rate', `${Math.round(metrics.closingRate)}%`, 'closed / responded')

    section('CAMPAIGN SUMMARY')
    header('Metric', 'Value', 'Basis')
    row('Total outreach', metrics.totalOutreach, 'influencers contacted')
    row('Responded', metrics.responded, `of ${metrics.totalOutreach} reached out`)
    row('Response rate', `${Math.round(metrics.responseRate)}%`, 'responded ÷ reached out')
    row('Closed collaborations', metrics.closed, 'agreed to work')
    row('Closing rate', `${Math.round(metrics.closingRate)}%`, 'closed ÷ responded')

    section('CAMPAIGN FUNNEL')
    header('Stage', 'Count', 'Percent', 'Basis')
    row('1. Reached out', metrics.totalOutreach, pctOf(metrics.totalOutreach, metrics.totalOutreach), 'all influencers in scope')
    row('2. Responded', metrics.responded, pctOf(metrics.responded, metrics.totalOutreach), 'of reached out')
    row('3. Closed collaboration', metrics.closed, pctOf(metrics.closed, metrics.responded), 'of responded')
    row('4. Not interested', metrics.notInterested, pctOf(metrics.notInterested, metrics.totalOutreach), 'of reached out')

    section('REASONS NOT INTERESTED')
    header('Bucket', 'Reason', 'Count', 'Percent of declines')
    HARD_PASS_REASONS.filter(r => (metrics.reasonsBreakdown[r] || 0) > 0).forEach(r =>
      row('Hard pass', r, metrics.reasonsBreakdown[r] || 0, pctOf(metrics.reasonsBreakdown[r] || 0, metrics.notInterested)))
    SOFT_PASS_REASONS.filter(r => (metrics.reasonsBreakdown[r] || 0) > 0).forEach(r =>
      row('Soft pass', r, metrics.reasonsBreakdown[r] || 0, pctOf(metrics.reasonsBreakdown[r] || 0, metrics.notInterested)))
    OTHER_PASS_REASONS.filter(r => (metrics.reasonsBreakdown[r] || 0) > 0).forEach(r =>
      row('Other', r, metrics.reasonsBreakdown[r] || 0, pctOf(metrics.reasonsBreakdown[r] || 0, metrics.notInterested)))
    row('Total', 'All declines', metrics.notInterested, '')
    row('Total', 'Hard pass', metrics.hardTotal, pctOf(metrics.hardTotal, metrics.notInterested))
    row('Total', 'Soft pass (re-approachable)', metrics.softTotal, pctOf(metrics.softTotal, metrics.notInterested))
    row('Total', 'Other', metrics.otherTotal, pctOf(metrics.otherTotal, metrics.notInterested))

    // ── Post Summary ───────────────────────────────────────────────────────
    section('POST SUMMARY')
    header('Metric', 'Value', 'Basis')
    row('Closed collaborations', metrics.closedCollaborations, 'agreed to work')
    row('Received product', metrics.receivedProduct, `posted (${metrics.posted}) + awaiting post (${metrics.noPost}) + lost (${metrics.lost})`)
    row('Posted', metrics.posted, `of ${metrics.receivedProduct} who received`)
    row('Post rate', `${Math.round(metrics.postRate)}%`, 'posted ÷ received product')

    section('PIPELINE STATUS BREAKDOWN')
    header('Status', 'Count', 'Percent of influencers in scope')
    row('No Order Yet', metrics.noOrderYet, pctOf(metrics.noOrderYet, metrics.totalOutreach))
    row('In Transit', metrics.inTransit, pctOf(metrics.inTransit, metrics.totalOutreach))
    row('Delivery Problem', metrics.deliveryProblem, pctOf(metrics.deliveryProblem, metrics.totalOutreach))
    row('Awaiting post (incl. No post · Late)', metrics.noPost, pctOf(metrics.noPost, metrics.totalOutreach))
    row('Lost (no post 90+ days)', metrics.lost, pctOf(metrics.lost, metrics.totalOutreach))
    row('Posted', metrics.posted, pctOf(metrics.posted, metrics.totalOutreach))

    section('NO-POST AGEING (since delivery)')
    header('Bucket', 'Count', 'Percent')
    metrics.agingData.forEach(b => row(b.label, b.count, b.percent))

    // ── Post Reach & Impression ────────────────────────────────────────────
    section('REACH & ENGAGEMENT TOTALS')
    header('Metric', 'Value', 'Basis')
    row('Total views', metrics.totalViews, 'detected posts')
    row('Total likes', metrics.totalLikes, '')
    row('Total comments', metrics.totalComments, '')
    row('Engagement rate', `${metrics.engagementRate.toFixed(2)}%`, '(likes + comments) ÷ views')
    row('Avg views / influencer', metrics.posted > 0 ? Math.round(metrics.totalViews / metrics.posted) : '—', `${metrics.posted} posted`)
    row('Total EMV', Math.round(metrics.totalEMV), 'all platforms combined')

    section('PLATFORM METRICS')
    header('Platform', 'Posted', 'Received', 'Post rate', 'Views', 'Likes', 'Comments', 'EMV ($)', 'EMV rate ($/1k views)')
    Object.entries(metrics.platformStats).forEach(([platform, stats]) => {
      const emv = metrics.platformEMV[platform as keyof typeof metrics.platformEMV]
      row(
        platform, stats.posted, stats.received,
        stats.received > 0 ? `${Math.round((stats.posted / stats.received) * 100)}%` : '—',
        stats.views, stats.likes, stats.comments, Math.round(emv),
        platform === 'Instagram' ? 10 : platform === 'TikTok' ? 6 : 18
      )
    })

    // ── Conversion & UGC ───────────────────────────────────────────────────
    section('CONVERSION')
    header('Metric', 'Value', 'Basis')
    row('Web clicks', metrics.totalClicks, 'affiliate attribution')
    row('Total sales (orders)', metrics.totalSalesQty, 'approved orders')
    row('Total revenue ($)', metrics.totalRevenue, 'influencer-driven sales')
    row('Conversion rate', `${metrics.conversionRate.toFixed(1)}%`, 'orders ÷ clicks')
    row('Avg order value ($)', Math.round(metrics.aov), 'revenue ÷ orders')
    row('Avg sale per influencer ($)', Math.round(metrics.avgSalePerInfluencer), 'revenue of those who posted ÷ all who posted')
    row('Influencers with sales', metrics.influencersWithSales, pctOf(metrics.influencersWithSales, metrics.posted) + ' of those who posted')

    section('CAMPAIGN SPEND & RETURN')
    header('Metric', 'Value', 'Basis')
    row('Total revenue ($)', metrics.totalRevenue, 'from influencer-driven sales')
    row('Product cost / COGS ($)', metrics.totalProductCost, 'per-partner product cost')
    row('Creator fees paid ($)', metrics.totalFeesPaid, 'per-partner fees paid')
    row('Commission paid ($)', metrics.totalCommPaid, 'per-partner commission paid')
    row('Total spend ($)', metrics.totalSpend, 'COGS + fees + commission')
    row('Net profit / loss ($)', metrics.profit, 'revenue − total spend')
    row('ROAS', metrics.roas === '—' ? '—' : `${metrics.roas}x`, 'revenue ÷ total spend')
    row('ROI', metrics.roi, 'net profit ÷ total spend')
    row('Break-even ($)', metrics.totalSpend, 'min revenue needed')

    section('UGC')
    header('Metric', 'Value', 'Basis')
    // Mirrors the UI: these have no backing column yet, so the export says so
    // rather than writing a 0 that reads as a real measurement.
    row('Usage rights granted', metrics.ugcTracked ? metrics.usageRights : untracked,
      metrics.ugcTracked ? pctOf(metrics.usageRights, metrics.closedCollaborations) + ' of closed collaborations' : 'no source field in schema')
    row('Content saved', metrics.ugcTracked ? metrics.contentSaved : untracked,
      metrics.ugcTracked ? pctOf(metrics.contentSaved, metrics.usageRights) + ' of usage rights granted' : 'no source field in schema')
    row('Ad codes given', metrics.adCodesTracked ? metrics.adCodesGiven : untracked,
      metrics.adCodesTracked ? pctOf(metrics.adCodesGiven, metrics.posted) + ' of those who posted' : 'no source field in schema')

    // ── Per-influencer detail (the original export, unchanged in meaning) ───
    section('INFLUENCER DETAIL')
    header('Name', 'Handle', 'Platform', 'Niche', 'Location', 'Date Added', 'Pipeline Status',
      'Rejection Reason', 'Views', 'Likes', 'Comments', 'Web Clicks', 'Sales (Units)',
      'Revenue ($)', 'Product Cost ($)', 'Fees Paid ($)', 'Commission Paid ($)',
      'Usage Rights', 'Content Saved', 'Ad Code Given')
    const flag = (v: boolean | null) => v === null ? untracked : v ? 'Yes' : 'No'
    outreachInfluencers.forEach(i => row(
      i.name || '', i.instagramHandle || '', i.platform || '', i.niche || '', i.location || '',
      i.createdAt?.split('T')[0] || '', i.pipelineStatus || '', i.rejectionReason || '',
      i.views || 0, i.likes || 0, i.comments || 0, i.clicks || 0, i.salesQty || 0, i.salesAmt || 0,
      i.prodCost || 0, i.feesPaid || 0, i.commissionPaid || 0,
      flag(i.usageRights), flag(i.contentSaved), flag(i.adCode)
    ))

    // Two files from one model. The styled workbook is what the user opens;
    // the CSV remains available for anything that parses it.
    const at = new Date()
    const stamp = exportStamp(at)
    const meta = {
      brandId: brandId ?? '',
      generatedAt: at,
      filters: {
        search,
        platform: filters.platform,
        niche: filters.niche,
        location: filters.location,
        dateRange: dateRangeLabel,
      },
      scopeCount: metrics.totalOutreach,
    }

    // A GENUINE .xlsx — a real ZIP of XML written by exceljs, so the format
    // matches the extension and Excel/WPS open it with no "file format and
    // extension don't match" prompt, WITH the design intact.
    //
    // This replaces two attempts that each gave up one half: the HTML-in-.xls
    // document kept the styling but always tripped the prompt (its bytes were
    // HTML however they were labelled), and the plain .csv removed the prompt
    // but took every fill, border and column width with it.
    //
    // toXlsx reads the SAME tagged row model as toCSV and the HTML renderer, so
    // every section, card figure and table row appears, and the palette and
    // column widths are the shared constants — the workbook and the HTML
    // document remain one visual system.
    downloadBlob(`instroom_analytics_${stamp}.xlsx`, await toXlsx(lines, meta))
  }


  // Export PDF: same `metrics` as the cards.
  const [pdfState, setPdfState] = useState<"idle" | "working" | "error">("idle")

  const exportPDF = async () => {
    if (pdfState === "working" || !brandId) return
    setPdfState("working")
    try {
      const { buildAnalyticsPdf } = await import("@/lib/analytics-pdf")
      const list = await fetchCached<{ brands: { id: string; name: string }[] }>("/api/brand/list", async () => {
        const response = await fetch("/api/brand/list")
        if (!response.ok) throw new Error(`Failed to load workspaces (${response.status})`)
        return response.json()
      }).catch(() => null)
      const brandName = list?.brands?.find(b => b.id === brandId)?.name ?? "Campaign"
      const footer = await fetch(`/api/brand/${brandId}/report-footer`)
        .then(r => (r.ok ? r.json() : { show: true }))
        .then(d => (d.show === false ? null : REPORT_FOOTER))
        .catch(() => REPORT_FOOTER)

      const m = metrics
      const pct = (v: number, t: number) => (t > 0 ? (v / t) * 100 : 0)
      const filterParts = [
        filters.platform !== "all" ? filters.platform : "",
        filters.niche !== "all" ? filters.niche : "",
        filters.location !== "all" ? filters.location : "",
        search.trim() ? `search "${search.trim()}"` : "",
      ].filter(Boolean)
      const dateLabel = dateOptions.find(o => o.value === filters.dateRange)?.label ?? dateRangeLabel
      const platforms = (["Instagram", "TikTok", "YouTube"] as const)

      const blob = await buildAnalyticsPdf({
        brandName,
        footer,
        dateRange: filters.dateRange === "custom" ? dateRangeLabel : dateLabel,
        filters: filterParts.join(" · "),
        sections: [
          {
            title: "Campaign summary",
            blocks: [
              { kind: "kpis", items: [
                { label: "Total outreach", value: String(m.totalOutreach), sub: "influencers contacted" },
                { label: "Responded", value: String(m.responded), sub: `of ${m.totalOutreach} reached out` },
                { label: "Response rate", value: `${Math.round(m.responseRate)}%`, sub: `${m.responded} responded` },
                { label: "Closed collaborations", value: String(m.closed), sub: "agreed to work" },
                { label: "Closing rate", value: `${Math.round(m.closingRate)}%`, sub: `of ${m.responded} who responded` },
              ] },
              { kind: "bars", title: "Campaign funnel", items: [
                { label: "Reached out", value: String(m.totalOutreach), pct: m.totalOutreach > 0 ? 100 : 0, note: formatPercent(m.totalOutreach, m.totalOutreach) },
                { label: "Responded", value: String(m.responded), pct: pct(m.responded, m.totalOutreach), note: formatPercent(m.responded, m.totalOutreach) },
                { label: "Closed collaboration", value: String(m.closed), pct: pct(m.closed, m.totalOutreach), note: formatPercent(m.closed, m.totalOutreach) },
                { label: "Completed", value: String(m.completed), pct: pct(m.completed, m.totalOutreach), note: formatPercent(m.completed, m.totalOutreach), color: "#0F6B3E" },
                { label: "Not interested", value: String(m.notInterested), pct: pct(m.notInterested, m.totalOutreach), note: formatPercent(m.notInterested, m.totalOutreach), color: "#E24B4A" },
              ] },
              { kind: "rows", title: "Reasons not interested", items: [
                { label: "Hard pass", value: String(m.hardTotal) },
                { label: "Soft pass", value: String(m.softTotal) },
                { label: "Other", value: String(m.otherTotal) },
                ...topRejectionReasons.map(([reason, count]) => ({ label: `Top reason: ${reason}`, value: String(count) })),
              ] },
            ],
          },
          {
            title: "Post summary",
            blocks: [
              { kind: "kpis", items: [
                { label: "Closed collaborations", value: String(m.closedCollaborations), sub: "agreed to work" },
                { label: "Received product", value: String(m.receivedProduct), sub: `posted (${m.posted}) + awaiting post (${m.noPost}) + lost (${m.lost})` },
                { label: "Posted", value: String(m.posted), sub: `of ${m.receivedProduct} who received` },
                { label: "Post rate", value: `${Math.round(m.postRate)}%`, sub: "posted ÷ received product" },
              ] },
              { kind: "rows", title: "Pipeline status", items: [
                { label: "No order yet", value: String(m.noOrderYet) },
                { label: "In transit", value: String(m.inTransit) },
                { label: "Delivery problem", value: String(m.deliveryProblem) },
                { label: "Awaiting post", value: String(m.noPost) },
                { label: "Posted", value: String(m.posted) },
                { label: "Lost (no post)", value: String(m.lost) },
                { label: "UGC", value: String(m.ugcDeals) },
              ] },
              { kind: "bars", title: "Post rate by platform", items: platforms.map(p => ({
                label: p,
                value: `${m.platformStats[p].posted} of ${m.platformStats[p].received}`,
                pct: pct(m.platformStats[p].posted, m.platformStats[p].received),
                note: formatPercent(m.platformStats[p].posted, m.platformStats[p].received),
              })) },
            ],
          },
          {
            title: "Reach & impression",
            blocks: [
              { kind: "kpis", items: [
                { label: "Total views", value: formatNumber(m.totalViews) },
                { label: "Total likes", value: formatNumber(m.totalLikes) },
                { label: "Total comments", value: formatNumber(m.totalComments) },
                { label: "Total EMV", value: formatMoney(Math.round(m.totalEMV)), sub: "all platforms combined" },
                { label: "Engagement rate", value: `${m.engagementRate.toFixed(2)}%`, sub: "(likes + comments) ÷ views" },
                { label: "Avg views / influencer", value: m.posted > 0 ? formatNumber(Math.round(m.totalViews / m.posted)) : "—", sub: `${m.posted} posted` },
              ] },
              { kind: "bars", title: "EMV by platform", items: platforms.map(p => ({
                label: `${p} · ${formatNumber(m.platformStats[p].views)} views`,
                value: formatMoney(Math.round(m.platformEMV[p])),
                pct: maxPlatformEMV > 0 ? (Math.round(m.platformEMV[p]) / maxPlatformEMV) * 100 : 0,
              })) },
            ],
          },
          {
            title: "Conversion & UGC",
            blocks: [
              { kind: "kpis", items: [
                { label: "Web clicks", value: m.totalClicks.toLocaleString() },
                { label: "Total sales (orders)", value: String(m.totalSalesQty) },
                { label: "Total revenue", value: formatMoney(m.totalRevenue) },
                { label: "Conversion rate", value: `${m.conversionRate.toFixed(1)}%` },
              ] },
              { kind: "rows", title: "Campaign spend & return", items: [
                { label: "Total revenue", value: formatMoney(m.totalRevenue) },
                { label: "Total spend (COGS + fees + commission)", value: formatMoney(m.totalSpend) },
                { label: "Net profit / loss", value: m.totalRevenue === 0 && m.totalSpend === 0 ? "—" : `${m.profit >= 0 ? "+" : ""}${formatMoney(m.profit)}` },
                { label: "ROAS", value: m.roas !== "—" ? `${m.roas}x` : "—" },
                { label: "ROI", value: m.roi },
                { label: "Break-even (min revenue needed)", value: formatMoney(m.totalSpend) },
                { label: "Avg order value (AOV)", value: formatMoney(Math.round(m.aov)) },
                { label: "Avg sale per influencer", value: formatMoney(Math.round(m.avgSalePerInfluencer)) },
                { label: "Influencers with sales", value: `${m.influencersWithSales} of ${m.posted}` },
                { label: "Product cost (total)", value: formatMoney(m.totalProductCost) },
              ] },
              { kind: "rows", title: "UGC", items: [
                { label: "Usage rights granted", value: m.ugcTracked ? String(m.usageRights) : "—" },
                { label: "Content saved", value: m.ugcTracked ? String(m.contentSaved) : "—" },
                { label: "Ad codes given", value: m.adCodesTracked ? String(m.adCodesGiven) : "—" },
              ] },
            ],
          },
        ],
      })
      const safeName = brandName.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "report"
      downloadBlob(`${safeName}_campaign_report_${exportStamp(new Date())}.pdf`, blob)
      setPdfState("idle")
    } catch (error) {
      console.error("[analytics] PDF export failed", error)
      setPdfState("error")
      setTimeout(() => setPdfState("idle"), 2500)
    }
  }

  const platformOptions = [
    { value: "all", label: "All platforms" },
    { value: "Instagram", label: "Instagram" },
    { value: "YouTube", label: "YouTube" },
    { value: "TikTok", label: "TikTok" }
  ]

  const dateOptions = [
    { value: "all", label: "All time" },
    { value: "7", label: "Last 7 days" },
    { value: "30", label: "Last 30 days" },
    { value: "90", label: "Last 90 days" },
    { value: "month", label: "This month" },
    { value: "custom", label: "Custom" }
  ]

  // Values are the stored names, which is what the API matches location/niche on.
  const nicheOptions = [
    { value: "all", label: "All niches" },
    ...brandNiches.map(n => ({ value: n.name, label: n.name })),
  ]

  const locationOptions = [
    { value: "all", label: "All locations" },
    ...brandLocations.map(l => ({ value: l.name, label: l.name })),
  ]

  // The shared vocabulary, not a local copy: these were hardcoded lists that
  // had to be edited in lockstep with the modal's, and still carried "Others"
  // under Hard pass after it moved to its own category.
  const visibleHardReasons  = HARD_PASS_REASONS.filter(r => (metrics.reasonsBreakdown[r] || 0) > 0)
  const visibleSoftReasons  = SOFT_PASS_REASONS.filter(r => (metrics.reasonsBreakdown[r] || 0) > 0)
  const visibleOtherReasons = OTHER_PASS_REASONS.filter(r => (metrics.reasonsBreakdown[r] || 0) > 0)
  // Same selection as before — hoisted out of the JSX so the card can tell
  // whether it has anything to show before it starts rendering rows.
  // Highest platform EMV — the shared scale for the EMV bars.
  const maxPlatformEMV = Math.max(0, ...Object.values(metrics.platformEMV).map(v => Math.round(v)))
  // Largest single reason count on the card — the shared scale for its bars.
  const maxReasonCount = Math.max(
    0,
    ...[...visibleHardReasons, ...visibleSoftReasons, ...visibleOtherReasons].map(r => metrics.reasonsBreakdown[r] || 0)
  )
  const topRejectionReasons = Object.entries(metrics.reasonsBreakdown)
    .filter(([_, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)

  if (revoked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 text-center">
        <div>
          <p className="text-lg font-semibold text-gray-800">This report link was turned off</p>
          <p className="mt-1 text-sm text-gray-500">Ask the person who shared it for a new link.</p>
        </div>
      </div>
    )
  }

  if ((status === "loading" && !shared) || isLoading) {
    return <DashboardSkeleton label="Fetching data..." />
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
        <div className="text-center">
          <div className="mb-2 text-lg text-red-600">Error loading data</div>
          <p className="text-gray-600">{error}</p>
          <button
            onClick={() => { void refetch() }}
            className="mt-4 h-9 rounded-lg bg-[#1FAE5B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#178a48] focus:outline-none focus:ring-2 focus:ring-[#1FAE5B] focus:ring-offset-1"
          >
            Try Again
          </button>
        </div>
      </div>
    )
  }

  return (
    // The boards' search row starts 24px down (their root's `p-6`). This bar
    // adds its own 10px of `py-2.5` inside, so the parent contributes 14px —
    // 14 + 10 = the same 24px, instead of the 34px a flat pt-6 produced. The
    // bar still pins to top-0 on scroll: the padding is on the parent, not on
    // the sticky element.
    <div className="flex min-h-screen flex-col bg-gray-50 pt-3.5">
      {/* ── Toolbar + tabs ────────────────────────────────────────────────
          One sticky block instead of two independently stuck bars. The tabs
          used to carry a hard-coded top-[73px] that had to match the
          toolbar's exact height; nesting both in a single sticky container
          means the offset can't fall out of sync.
          ------------------------------------------------------------------ */}
      <div className="sticky top-0 z-10 border-b border-gray-200 bg-white">
        {/* Search → Filters → count. Same order, controls and geometry as the
            Post Tracker / Manage Influencers toolbars (post-tracker/page.tsx:1193). */}
        {shared ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 sm:px-6">
            <p className="text-base font-semibold text-gray-900">{shared.brandName} · Campaign report</p>
            <p className="text-sm text-gray-500">{describeShareFilters(shared.filters)}</p>
            <p className={`text-sm text-gray-500 ${NUM}`}>
              {metrics.totalOutreach} influencer{metrics.totalOutreach !== 1 ? "s" : ""}
            </p>
            <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-gray-500">
              <span className="h-2 w-2 rounded-full bg-[#1FAE5B]" /> Live · read-only
            </span>
          </div>
        ) : (
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 sm:px-6">
          <div className="relative min-w-[200px] max-w-xs flex-1">
            <IconSearch size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search influencer..."
              aria-label="Search influencer"
              data-tour="analytics-search"
              className="h-9 w-full rounded-lg border border-[#0F6B3E]/20 pl-9 pr-8 text-sm outline-none focus:ring-2 focus:ring-[#1FAE5B]"
            />
            {search && (
              <button
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 transition hover:text-gray-600"
              >
                <IconX size={14} />
              </button>
            )}
          </div>

          {/* Anchor: static below lg so the panel spans the header (no overflow),
              button-anchored from lg up where the single row fits. */}
          <div className="static lg:relative" ref={filterContainerRef}>
            <button
              onClick={toggleFilters}
              aria-expanded={showFilters}
              data-tour="analytics-filters"
              className={`${CONTROL} flex items-center gap-1.5 border px-3 font-medium transition-colors ${
                hasActiveFilters
                  ? 'border-[#1FAE5B] bg-[#1FAE5B] text-white'
                  : 'border-[#0F6B3E]/20 text-gray-700 hover:border-[#0F6B3E]/40'
              }`}
            >
              <IconFilter size={15} />
              Filters
              {activeFilterCount > 0 && (
                <span className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
                  hasActiveFilters ? 'bg-white/20 text-white' : 'bg-[#1FAE5B] text-white'
                } ${NUM}`}>
                  {activeFilterCount}
                </span>
              )}
            </button>

            {showFilters && (
              /* Width is content-driven (w-max) rather than a fixed 420px: the
                 four dropdowns set their own widths below, so the panel is
                 exactly as wide as one clean row needs and no wider. On mobile
                 it spans the viewport minus the page gutter instead. p-4 keeps
                 it compact; left-0 hangs it directly under the button. */
              <div className="absolute left-4 right-4 top-full z-30 mt-2 rounded-xl border border-gray-200 bg-white p-4 shadow-lg lg:left-0 lg:right-auto lg:w-[420px] lg:max-w-[90vw] max-h-[calc(100vh-240px)] overflow-y-auto">
                <InlineFilterPanel
                  isOpen={showFilters}
                  filters={filters}
                  onFilterChange={handleFilterChange}
                  platformOptions={platformOptions}
                  dateOptions={dateOptions}
                  nicheOptions={nicheOptions}
                  locationOptions={locationOptions}
                  onReset={resetFilters}
                  hasActiveFilters={hasActiveFilters}
                  onCancel={cancelFilters}
                  onApply={() => setShowFilters(false)}
                />
              </div>
            )}
          </div>

          {/* Subtle metadata, and it counts the subset actually being charted. */}
          <p className={`ml-1 text-sm text-gray-500 ${NUM}`}>
            {metrics.totalOutreach} of {totalOutreachInfluencers} influencer{totalOutreachInfluencers !== 1 ? 's' : ''}
          </p>

          {/* Real freshness, from the shared cache entry this view renders
              from — same component and placement on every board. */}
          <DataSyncStatus cacheKey={session?.user?.id && brandId ? `/api/analytics?${analyticsQuery}` : null} />

          {canShare && brandId && (
            <ShareReportButton
              brandId={brandId}
              filters={filters}
              className={`${CONTROL} ml-auto flex items-center gap-1.5 border border-[#0F6B3E]/20 px-3 font-medium text-gray-700 transition-colors hover:border-[#0F6B3E]/40`}
            />
          )}

          {/* The page's one export action, so it carries the primary treatment
              rather than the neutral toolbar border — BTN_PRIMARY is the same
              green the page's "Try Again" uses, on CONTROL's height and radius.
              min-w is sized for the longest label ("Export failed"), and every
              state keeps the same geometry, so an outcome never reflows the
              toolbar. Only the fill, icon and label change. */}
          <button
            onClick={exportPDF}
            disabled={pdfState === "working" || isLoading}
            title={pdfState === "error" ? "Something went wrong building the PDF — try again" : "Download a client-ready PDF of this report"}
            className={`${CONTROL} flex items-center gap-1.5 border px-3 font-medium transition-colors ${
              pdfState === "error" ? "border-red-300 text-red-600" : "border-[#0F6B3E]/20 text-gray-700 hover:border-[#0F6B3E]/40"
            } ${canShare && brandId ? "" : "ml-auto"} ${pdfState === "working" ? "cursor-wait" : ""}`}
          >
            {pdfState === "working" ? <IconLoader2 size={16} className="animate-spin" /> : <IconFileTypePdf size={16} />}
            {pdfState === "working" ? "Building PDF…" : pdfState === "error" ? "PDF failed" : "Export PDF"}
          </button>

          <button
            onClick={exportCSV}
            disabled={exportState === "working" || isLoading}
            data-tour="analytics-export"
            aria-live="polite"
            aria-busy={exportState === "working"}
            title={
              exportState === "error"
                ? "Something went wrong building the file — try again"
                : `Export the ${metrics.totalOutreach} influencer${metrics.totalOutreach !== 1 ? "s" : ""} currently in scope`
            }
            className={`${BTN_PRIMARY} ${
              exportState === "error" ? BTN_FILL.danger : BTN_FILL.brand
            } min-w-[140px] justify-center ${
              exportState === "working" ? "cursor-wait" : ""
            }`}
          >
            {exportState === "working" ? (
              <>
                <IconLoader2 size={16} className="animate-spin text-white/80" />
                Exporting…
              </>
            ) : exportState === "done" ? (
              <>
                <IconCheck size={16} className="text-white" />
                Exported
              </>
            ) : exportState === "error" ? (
              <>
                <IconAlertTriangle size={16} className="text-white" />
                Export failed
              </>
            ) : (
              <>
                <IconDownload size={16} className="text-white" />
                Export CSV
              </>
            )}
          </button>
        </div>
        )}

        {/* Scrolls horizontally on narrow screens rather than wrapping into
            two rows of tabs; the scrollbar itself is hidden. */}
        <div
          role="tablist"
          aria-label="Analytics views"
          data-tour="analytics-tabs"
          className="flex gap-1 overflow-x-auto border-t border-gray-100 px-4 sm:px-6 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <Tab label="Campaign Summary" isActive={activeTab === 0} onClick={() => setActiveTab(0)} />
          <Tab label="Post Summary" isActive={activeTab === 1} onClick={() => setActiveTab(1)} />
          <Tab label="Post Reach & Impression" isActive={activeTab === 2} onClick={() => setActiveTab(2)} />
          <Tab label="Conversion & UGC" isActive={activeTab === 3} onClick={() => setActiveTab(3)} />
        </div>
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1 p-4 sm:p-6">
        {/* Tab 0: Campaign Summary */}
        {activeTab === 0 && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <MetricCard
                label="Total outreach" value={metrics.totalOutreach} subLabel="influencers contacted"
                info="Influencers you have actually reached out to — a logged outreach, or a contact status/stage the app only writes once someone has been contacted. Influencers merely imported or approved are not counted. This is the base of the funnel and the denominator of Response rate."
              />
              <MetricCard
                label="Responded" value={metrics.responded} subLabel={`of ${metrics.totalOutreach} reached out`}
                info="Everyone who moved beyond being merely reached out to — Contacted, In Conversation, Deal Agreed and Not Interested — plus anyone with a recorded response on their outreach or a reply captured in the Inbox. An umbrella metric: Closed collaborations and Not interested are both counted inside it, so it is the denominator of Closing rate."
              />
              <MetricCard
                label="Response rate" value={`${Math.round(metrics.responseRate)}%`} subLabel={`${metrics.responded} responded`} isGreen
                info="Responded ÷ Total outreach × 100. How many of the influencers you contacted actually answered."
              />
              <MetricCard
                label="Closed collaborations" value={metrics.closed} subLabel="agreed to work"
                info="Collaborations that reached Deal Agreed and moved on into the post-collaboration flow — For Order Creation, In Transit, Content Pending and Posted. Counted cumulatively, so an influencer who has already posted is still counted here."
              />
              <MetricCard
                label="Closing rate" value={`${Math.round(metrics.closingRate)}%`} subLabel={`of ${metrics.responded} who responded`} isGreen
                info="Closed collaborations ÷ Responded × 100. Of the influencers who engaged, how many turned into an agreed collaboration. Closed is a subset of Responded, so this can never exceed 100%."
              />
            </div>

            <div className="grid items-stretch gap-4 md:grid-cols-2">
              {/* Campaign Funnel */}
              <SectionCard title="Campaign funnel">
                <FunnelStep index={1} name="Reached out" value={metrics.totalOutreach} total={metrics.totalOutreach} color="#1FAE5B" />
                <FunnelStep index={2} name="Responded" value={metrics.responded} total={metrics.totalOutreach} color="#1FAE5B"
                  dropOff={metrics.totalOutreach > 0 ? `▼ ${Math.round((1 - metrics.responded / metrics.totalOutreach) * 100)}% drop-off` : undefined} />
                <FunnelStep index={3} name="Closed collaboration" value={metrics.closed} total={metrics.responded} color="#5BC98A"
                  dropOff={metrics.responded > 0 ? `▼ ${Math.round((1 - metrics.closed / metrics.responded) * 100)}% closing drop-off` : undefined} />
                {/* total is `responded`, not `totalOutreach`: Not Interested is
                    a subset of Responded (a decline is itself a reply — see
                    metrics.responded's own comment), so its percentage has to
                    read "of responded" like Closed collaboration's does, not
                    "of reached out" as if it sat at the same funnel depth as
                    Responded itself. The COUNT was already correct; only the
                    denominator this step displayed against was wrong. */}
                <FunnelStep index={4} name="Completed" value={metrics.completed} total={metrics.closed} color="#0F6B3E"
                  dropOff={metrics.closed > 0 ? `▼ ${Math.round((1 - metrics.completed / metrics.closed) * 100)}% not yet completed` : undefined} />
                <FunnelStep index={5} name="Not interested" value={metrics.notInterested} total={metrics.responded} color="#E24B4A" isLast />
              </SectionCard>

              {/* Reasons not interested */}
              <SectionCard
                title="Reasons not interested"
                hint="· hover a reason for context"
                footer={
                  metrics.notInterested > 0 ? (
                    /* Three aligned figures instead of a sentence — the same
                       information, but scannable and far quieter. */
                    <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                      <span className={`text-xs text-gray-500 ${NUM}`}>
                        <span className="font-semibold text-gray-900">{metrics.notInterested}</span> total declines
                      </span>
                      <span className={`text-xs text-gray-500 ${NUM}`}>
                        <span className="font-semibold text-rose-700">{metrics.hardTotal}</span> hard pass
                      </span>
                      <span className={`text-xs text-gray-500 ${NUM}`}>
                        <span className="font-semibold text-sky-700">{metrics.softTotal}</span> soft pass
                      </span>
                      {metrics.otherTotal > 0 && (
                        <span className={`text-xs text-gray-500 ${NUM}`}>
                          <span className="font-semibold text-gray-700">{metrics.otherTotal}</span> other
                        </span>
                      )}
                    </div>
                  ) : undefined
                }
              >
                <div className="space-y-5">
                  <div>
                    <ReasonGroupHeading tone="hard" label="Hard pass" note="— don't reach out soon" total={metrics.hardTotal} />
                    {visibleHardReasons.length > 0 ? (
                      visibleHardReasons.map(reason => (
                        <ReasonRow key={reason} name={reason} count={metrics.reasonsBreakdown[reason] || 0} total={metrics.notInterested} max={maxReasonCount} color={reasonColors[reason]} />
                      ))
                    ) : (
                      <EmptyState>None in current filter.</EmptyState>
                    )}
                  </div>

                  <div className="border-t border-gray-100 pt-3">
                    <ReasonGroupHeading tone="soft" label="Soft pass" note="— timing/logistics only, follow up next campaign" total={metrics.softTotal} />
                    {visibleSoftReasons.length > 0 ? (
                      visibleSoftReasons.map(reason => (
                        <ReasonRow key={reason} name={reason} count={metrics.reasonsBreakdown[reason] || 0} total={metrics.notInterested} max={maxReasonCount} color={reasonColors[reason]} />
                      ))
                    ) : (
                      <EmptyState>None in current filter.</EmptyState>
                    )}
                  </div>

                  {/* Other — rendered only when it has something in it, unlike
                      the two passes above. It holds one reason ("Others") plus
                      anything unrecognised, so an empty-state row for it would
                      be noise on most boards. */}
                  {visibleOtherReasons.length > 0 && (
                    <div className="border-t border-gray-100 pt-3">
                      <ReasonGroupHeading tone="other" label="Other" note="— miscellaneous; see the note on each decline" total={metrics.otherTotal} />
                      {visibleOtherReasons.map(reason => (
                        <ReasonRow key={reason} name={reason} count={metrics.reasonsBreakdown[reason] || 0} total={metrics.notInterested} max={maxReasonCount} color={reasonColors[reason]} />
                      ))}
                    </div>
                  )}
                </div>
              </SectionCard>
            </div>

            {/* Hard vs Soft Pass Donut */}
            <div className="grid items-stretch gap-4 md:grid-cols-2">
              <SectionCard title="Hard pass vs Soft pass">
                <DonutChart
                  segments={[
                    { label: 'Hard pass', value: metrics.hardTotal, color: '#E24B4A' },
                    { label: 'Soft pass (re-approachable)', value: metrics.softTotal, color: '#2C8EC4' }
                  ]}
                  centerLabel={metrics.notInterested}
                  centerSub="total declines"
                />
              </SectionCard>

              <SectionCard title="Top rejection reasons">
                <div className="space-y-1.5">
                  {topRejectionReasons.length === 0 && (
                    <EmptyState>No rejections in current filter.</EmptyState>
                  )}
                  {topRejectionReasons
                    .map(([reason, count]) => (
                      <div key={reason} className="flex min-w-0 items-center gap-2.5 rounded-lg bg-gray-50 px-2.5 py-2">
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: reasonColors[reason] || '#888' }} />
                        <span className="min-w-0 flex-1 truncate text-sm text-gray-700">{reason}</span>
                        {/* declineBucket is the same classifier the modal and
                            the API use, so this tag cannot drift from them. */}
                        <span className={`shrink-0 text-[10px] font-semibold uppercase ${
                          declineBucket(reason) === 'hard' ? 'text-rose-600'
                            : declineBucket(reason) === 'soft' ? 'text-sky-600' : 'text-gray-500'
                        }`}>
                          {declineBucket(reason) === 'hard' ? 'Hard' : declineBucket(reason) === 'soft' ? 'Soft' : 'Other'}
                        </span>
                        <span className={`w-8 shrink-0 text-right text-sm font-semibold text-gray-900 ${NUM}`}>{count}</span>
                      </div>
                    ))}
                </div>
              </SectionCard>
            </div>
          </div>
        )}

        {/* Tab 1: Post Summary */}
        {activeTab === 1 && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <MetricCard
                label="Closed collaborations" value={metrics.closedCollaborations} subLabel="agreed to work"
                info="The same closed collaborations as the Campaign Summary: influencers who agreed and entered the post-collaboration flow. This is where the funnel continues — from a closed deal to a published post."
              />
              <MetricCard
                label="Received product" value={metrics.receivedProduct} subLabel={`posted (${metrics.posted}) + awaiting post (${metrics.noPost}) + lost (${metrics.lost})`}
                info="Influencers whose product has arrived, so a post is now expected: Posted, Awaiting post (delivered but not posted yet, including No post · Late) and Lost (no post 90+ days after delivery). Influencers with no order yet, in transit, or with a delivery problem are excluded, and it is the denominator of Post rate."
              />
              <MetricCard
                label="Posted" value={metrics.posted} subLabel={`of ${metrics.receivedProduct} who received`} isGreen
                info="Influencers who published their content — the Posted stage in the Post Tracker, whether the post was detected automatically or the stage was set manually."
              />
              <MetricCard
                label="Post rate" value={`${Math.round(metrics.postRate)}%`} subLabel="posted ÷ received product" isGreen
                info="Posted ÷ Received product × 100. Of the influencers who received your product, how many actually posted. The last step of the funnel: outreach → response → closed collaboration → post."
              />
            </div>

            <div className="grid items-stretch gap-4 md:grid-cols-2">
              <SectionCard
                title="Pipeline status breakdown"
                footnote="% is each state's share of all influencers in view — these stages are mutually exclusive. Awaiting post includes No post · Late; only Lost (no post 90+ days after delivery) counts as a loss. Post rate uses received (Posted + Awaiting post + Lost) as its base."
              >
                <PipelineItem status="No Order Yet" count={metrics.noOrderYet} total={metrics.totalOutreach} color="#B4B2A9" />
                <PipelineItem status="In Transit" count={metrics.inTransit} total={metrics.totalOutreach} color="#2C8EC4" />
                <PipelineItem status="Delivery Problem" count={metrics.deliveryProblem} total={metrics.totalOutreach} color="#E24B4A" />
                <PipelineItem status="Awaiting post" count={metrics.noPost} total={metrics.totalOutreach} color="#F4B740" agingData={metrics.agingData} />
                <PipelineItem status="Lost" count={metrics.lost} total={metrics.totalOutreach} color="#9CA3AF" />
                <PipelineItem status="Posted" count={metrics.posted} total={metrics.totalOutreach} color="#1FAE5B" />
                {metrics.ugcDeals > 0 && <PipelineItem status="UGC (no post required)" count={metrics.ugcDeals} total={metrics.totalOutreach} color="#9B7FD4" />}
              </SectionCard>

              <div className="flex flex-col gap-4">
                <SectionCard title="Post rate by platform" hint="Posted ÷ Received">
                  {Object.entries(metrics.platformStats).map(([platform, stats]) => (
                    <PlatformRow key={platform} platform={platform} posted={stats.posted} received={stats.received}
                      color={platformConfig[platform as keyof typeof platformConfig].color}
                      iconBg={platformConfig[platform as keyof typeof platformConfig].bg} />
                  ))}
                </SectionCard>

                <SectionCard title="Posted vs Not Posted" className="flex-1">
                  <DonutChart
                    segments={[
                      { label: 'Posted', value: metrics.posted, color: '#1FAE5B' },
                      { label: 'Awaiting post', value: metrics.noPost, color: '#F4B740' },
                      { label: 'Lost', value: metrics.lost, color: '#9CA3AF' },
                      { label: 'No Order Yet', value: metrics.noOrderYet, color: '#B4B2A9' },
                      { label: 'In Transit', value: metrics.inTransit, color: '#2C8EC4' },
                      { label: 'Delivery Problem', value: metrics.deliveryProblem, color: '#E24B4A' },
                      { label: 'UGC (no post required)', value: metrics.ugcDeals, color: '#9B7FD4' },
                    ]}
                    centerLabel={`${Math.round(metrics.postRate)}%`}
                    centerSub="post rate"
                  />
                </SectionCard>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Post Reach & Impression */}
        {activeTab === 2 && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile value={formatNumber(metrics.totalViews)} label="Total views" />
              <StatTile value={formatNumber(metrics.totalLikes)} label="Total likes" />
              <StatTile value={formatNumber(metrics.totalComments)} label="Total comments" />
              <StatTile value={formatMoney(Math.round(metrics.totalEMV))} label="Total EMV" />
            </div>

            <div className="grid items-stretch gap-4 md:grid-cols-2">
              <SectionCard
                title="EMV by platform"
                hint="(Estimated Media Value)"
                footnote="Rates: Instagram $10 · TikTok $6 · YouTube $18 per 1,000 views"
              >
                {Object.entries(metrics.platformEMV).map(([platform, emv]) => (
                  <EMVRow key={platform} platform={platform} views={metrics.platformStats[platform as keyof typeof metrics.platformStats].views}
                    emv={Math.round(emv)} maxEmv={maxPlatformEMV} color={platformConfig[platform as keyof typeof platformConfig].color}
                    iconBg={platformConfig[platform as keyof typeof platformConfig].bg}
                    rate={platform === 'Instagram' ? 10 : platform === 'TikTok' ? 6 : 18} />
                ))}
              </SectionCard>

              <SectionCard title="Engagement breakdown">
                <div className="divide-y divide-gray-100 [&>*]:py-3 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
                  <MetricCard nested label="Engagement rate" value={`${metrics.engagementRate.toFixed(2)}%`} subLabel="(likes + comments) ÷ views" isGreen />
                  <MetricCard nested label="Avg views / influencer" value={metrics.posted > 0 ? formatNumber(Math.round(metrics.totalViews / metrics.posted)) : '—'} subLabel={`${metrics.posted} posted`} />
                  <MetricCard nested label="Total EMV" value={formatMoney(Math.round(metrics.totalEMV))} subLabel="all platforms combined" isGreen />
                </div>
              </SectionCard>
            </div>

            <div className="grid items-stretch gap-4 md:grid-cols-2">
              <SectionCard title="Views share by platform">
                <DonutChart
                  segments={Object.entries(metrics.platformStats).map(([platform, stats]) => ({ label: platform, value: stats.views, color: platformConfig[platform as keyof typeof platformConfig].color }))}
                  centerLabel={formatNumber(metrics.totalViews)} centerSub="total views"
                />
              </SectionCard>
              <SectionCard title="EMV share by platform">
                <DonutChart
                  segments={Object.entries(metrics.platformEMV).map(([platform, emv]) => ({ label: platform, value: Math.round(emv), color: platformConfig[platform as keyof typeof platformConfig].color }))}
                  centerLabel={`$${formatNumber(Math.round(metrics.totalEMV))}`} centerSub="total EMV"
                />
              </SectionCard>
            </div>
          </div>
        )}

        {/* Tab 3: Conversion & UGC */}
        {activeTab === 3 && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile value={metrics.totalClicks.toLocaleString()} label="Web clicks" />
              <StatTile value={metrics.totalSalesQty} label="Total sales (orders)" />
              <StatTile value={formatMoney(metrics.totalRevenue)} label="Total revenue" />
              <StatTile value={`${metrics.conversionRate.toFixed(1)}%`} label="Conversion rate" />
            </div>

            {/* Campaign Spend & Return */}
            <SectionCard
              title="Campaign spend & return"
              footnote="Total spend = product cost (COGS) + creator fees paid + commission paid"
            >
              <div className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-3">
                <MetricCard nested label="Total revenue" value={formatMoney(metrics.totalRevenue)} subLabel="from influencer-driven sales" isGreen />
                <MetricCard nested label="Total spend" value={formatMoney(metrics.totalSpend)} subLabel="COGS + fees + commission" />
                {metrics.totalRevenue === 0 && metrics.totalSpend === 0 ? (
                  <MetricCard nested label="Net profit / loss" value="—" subLabel="no revenue or spend yet" />
                ) : (
                  <MetricCard nested label="Net profit / loss" value={`${metrics.profit >= 0 ? '+' : ''}${formatMoney(metrics.profit)}`} subLabel={metrics.profit >= 0 ? 'profitable campaign' : 'loss-making campaign'} isGreen={metrics.profit >= 0} />
                )}
                <MetricCard nested label="ROAS" value={metrics.roas !== '—' ? `${metrics.roas}x` : '—'} subLabel="revenue ÷ total spend" isGreen={typeof metrics.roas === 'string' ? parseFloat(metrics.roas) >= 1 : false} />
                <MetricCard nested label="ROI" value={metrics.roi} subLabel="net profit ÷ total spend" isGreen={metrics.profit >= 0} />
                <MetricCard nested label="Break-even" value={formatMoney(metrics.totalSpend)} subLabel="min revenue needed" />
              </div>

              <div className="mt-4 space-y-1.5 border-t border-gray-100 pt-4">
                <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg bg-gray-50 px-2.5 py-2">
                  <span className="min-w-0 truncate text-sm text-gray-600">🛍 Product cost (COGS)</span>
                  <span className={`shrink-0 text-sm font-semibold text-gray-900 ${NUM}`}>{formatMoney(metrics.totalProductCost)}</span>
                </div>
                <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg bg-gray-50 px-2.5 py-2">
                  <span className="min-w-0 truncate text-sm text-gray-600">💸 Creator fees paid</span>
                  <span className={`shrink-0 text-sm font-semibold text-gray-900 ${NUM}`}>{formatMoney(metrics.totalFeesPaid)}</span>
                </div>
                <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg bg-gray-50 px-2.5 py-2">
                  <span className="min-w-0 truncate text-sm text-gray-600">🔗 Commission paid</span>
                  <span className={`shrink-0 text-sm font-semibold text-gray-900 ${NUM}`}>{formatMoney(metrics.totalCommPaid)}</span>
                </div>
              </div>
            </SectionCard>

            <div className="grid items-stretch gap-4 md:grid-cols-2">
              <SectionCard title="Additional conversion metrics">
                <div className="grid grid-cols-1 gap-x-6 gap-y-4 min-[380px]:grid-cols-2">
                  <MetricCard nested label="Avg order value (AOV)" value={formatMoney(Math.round(metrics.aov))} subLabel="revenue ÷ orders" isGreen />
                  <MetricCard nested label="Avg sale per influencer" value={formatMoney(Math.round(metrics.avgSalePerInfluencer))} subLabel="their revenue ÷ all who posted" isGreen />
                  <MetricCard nested label="Influencers with sales" value={`${metrics.influencersWithSales} (${formatPercent(metrics.influencersWithSales, metrics.posted)})`} subLabel="of those who posted" isGreen />
                  <MetricCard nested label="Product cost (total)" value={formatMoney(metrics.totalProductCost)} subLabel="cost of products sent" />
                </div>
              </SectionCard>

              <SectionCard title="Influencers with sales vs without">
                <DonutChart
                  segments={[
                    { label: 'With sales', value: metrics.influencersWithSales, color: '#1FAE5B' },
                    { label: 'No sales', value: metrics.posted - metrics.influencersWithSales, color: '#f0f0ee' }
                  ]}
                  centerLabel={formatPercent(metrics.influencersWithSales, metrics.posted)}
                  centerSub="conversion rate"
                />
              </SectionCard>
            </div>

            {/* UGC Overview */}
            <div className="space-y-3">
              <div className={LABEL}>UGC overview</div>
              {metrics.ugcTracked ? (
                <>
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                    <StatTile value={metrics.usageRights} label="Usage rights granted" sub={`${formatPercent(metrics.usageRights, metrics.closedCollaborations)} of closed collaborations`} />
                    <StatTile value={metrics.contentSaved} label="Content saved" sub={`${formatPercent(metrics.contentSaved, metrics.usageRights)} of usage rights granted`} />
                    <StatTile value={metrics.adCodesGiven} label="Ad codes given" sub={`${formatPercent(metrics.adCodesGiven, metrics.posted)} of those who posted`} />
                  </div>

                  <SectionCard
                    title="UGC rights breakdown"
                    footnote={`Content saved (${metrics.contentSaved}) is always ≤ usage rights granted (${metrics.usageRights}). You can only save content you have the rights to use.`}
                  >
                    <DonutChart
                      segments={[
                        { label: 'Usage rights granted', value: metrics.usageRights, color: '#1FAE5B' },
                        { label: 'Content saved', value: metrics.contentSaved, color: '#2C8EC4' },
                        { label: 'Ad code given', value: metrics.adCodesGiven, color: '#F4B740' },
                        { label: 'No rights', value: Math.max(0, metrics.closedCollaborations - metrics.usageRights), color: '#e0e0de' }
                      ]}
                      centerLabel={formatPercent(metrics.usageRights, metrics.closedCollaborations)}
                      centerSub="rights granted"
                    />
                  </SectionCard>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                  <StatTile value="—" label="Usage rights granted" sub="not tracked yet" />
                  <StatTile value="—" label="Content saved" sub="not tracked yet" />
                  {metrics.adCodesTracked ? (
                    <StatTile value={metrics.adCodesGiven} label="Ad codes given" sub={`${formatPercent(metrics.adCodesGiven, metrics.posted)} of those who posted`} />
                  ) : (
                    <StatTile value="—" label="Ad codes given" sub="not tracked yet" />
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {shared?.showFooter && (
        <footer className="pb-6 pt-2 text-center">
          <a
            href={REPORT_FOOTER.url}
            target="_blank"
            rel="noopener"
            className="text-xs text-gray-400 transition-colors hover:text-gray-600"
          >
            {REPORT_FOOTER.text}
          </a>
        </footer>
      )}

      <style>{`
        @keyframes slideIn {
          from { opacity: 0; transform: translateX(-20px); }
          to { opacity: 1; transform: translateX(0); }
        }
        .animate-slideIn { animation: slideIn 0.3s ease-out; }
        .group:hover .group-hover\\:block { display: block; }
      `}</style>
    </div>
  )
}
