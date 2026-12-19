// ─── Influencers List activity ───────────────────────────────────────────────
// Who added, edited, approved / declined or deleted an influencer on the
// Influencers List, and who added, changed or removed a column. Read from
// ActivityLog; Pipeline and Post Tracker moves are left out on purpose.

import { COLUMN_ACTIONS, describeColumnChange, type ColumnHistoryEntry, type ColumnSnapshot } from "@/lib/column-history"

export const INFLUENCER_ACTIONS = {
  added: "influencer.added",
  updated: "influencer.updated",
  identity: "influencer.identity_changed",
  approval: "influencer.approval_changed",
  removed: "influencer.removed",
} as const

export type ActivityKind = "added" | "edited" | "approval" | "deleted" | "columns"

export const ACTIVITY_FILTERS: { id: "all" | ActivityKind; label: string }[] = [
  { id: "all", label: "All" },
  { id: "added", label: "Added" },
  { id: "edited", label: "Edited" },
  { id: "approval", label: "Approved / Declined" },
  { id: "deleted", label: "Deleted" },
  { id: "columns", label: "Columns" },
]

export const ACTIONS_BY_KIND: Record<ActivityKind, string[]> = {
  added: [INFLUENCER_ACTIONS.added],
  edited: [INFLUENCER_ACTIONS.updated, INFLUENCER_ACTIONS.identity],
  approval: [INFLUENCER_ACTIONS.approval],
  deleted: [INFLUENCER_ACTIONS.removed],
  columns: Object.values(COLUMN_ACTIONS),
}

export const ALL_ACTIVITY_ACTIONS = Object.values(ACTIONS_BY_KIND).flat()

export function kindOf(action: string): ActivityKind {
  for (const [kind, actions] of Object.entries(ACTIONS_BY_KIND) as [ActivityKind, string[]][]) {
    if (actions.includes(action)) return kind
  }
  return "edited"
}

const FIELD_LABELS: Record<string, string> = {
  handle: "handle",
  platform: "platform",
  full_name: "name",
  email: "contact info",
  gender: "gender",
  niche: "niche",
  location: "location",
  bio: "bio",
  social_link: "social link",
  follower_count: "followers",
  engagement_rate: "engagement rate",
  avg_likes: "avg likes",
  avg_comments: "avg comments",
  avg_views: "avg views",
  notes: "notes",
  agreed_rate: "rate",
  custom_columns: "custom columns",
}

export type ActivityEntry = {
  id: string
  kind: ActivityKind
  at: string
  by: string
  /** "@handle" for an influencer, null for a column change. */
  subject: string | null
  text: string
}

type Details = Record<string, unknown>

const str = (v: unknown) => (typeof v === "string" && v ? v : null)

/** One plain sentence for a log row. `handle` is the creator, when known. */
/** A placeholder row the sheet saves before a handle is typed ("@draft:<uuid>"). */
export function isDraftHandle(handle: string | null | undefined): boolean {
  return !!handle && /^@?draft:/i.test(handle)
}

export function describeActivity(action: string, d: Details, handle: string | null): string {
  const draft = isDraftHandle(handle)
  const who = draft ? "an empty row" : handle ? `@${handle.replace(/^@/, "")}` : "an influencer"
  switch (action) {
    case INFLUENCER_ACTIONS.added: {
      const method = str(d.method)
      return `Added ${who}${method && method !== "manual" ? ` (${method})` : ""}`
    }
    case INFLUENCER_ACTIONS.removed:
      return `Deleted ${who}`
    case INFLUENCER_ACTIONS.identity:
      return `Changed ${who}'s handle / platform${str(d.from) && str(d.to) ? `: ${d.from} → ${d.to}` : ""}`
    case INFLUENCER_ACTIONS.approval: {
      const to = str(d.to) ?? "a new status"
      if (d.bulk) {
        const n = typeof d.count === "number" ? d.count : 0
        return `${to} ${n} influencer${n === 1 ? "" : "s"} at once`
      }
      const from = str(d.from)
      const notes = str(d.notes)
      return `${to === "Approved" ? "Approved" : to === "Declined" ? "Declined" : `Set approval to ${to} for`} ${who}${from && from !== to ? ` (was ${from})` : ""}${to === "Declined" && notes ? `: ${notes}` : ""}`
    }
    case INFLUENCER_ACTIONS.updated: {
      const fields = Array.isArray(d.fields) ? (d.fields as unknown[]).filter((f): f is string => typeof f === "string") : []
      const labels = [...new Set(fields.map((f) => FIELD_LABELS[f]).filter(Boolean))]
      return `Edited ${who}${labels.length ? `: ${labels.join(", ")}` : ""}`
    }
    default: {
      if ((Object.values(COLUMN_ACTIONS) as string[]).includes(action)) {
        const entry: ColumnHistoryEntry = {
          id: "", at: "", by: "",
          action: action as ColumnHistoryEntry["action"],
          column: (d.column as ColumnSnapshot) ?? null,
          before: (d.before as ColumnSnapshot) ?? null,
          valuesRemoved: typeof d.valuesRemoved === "number" ? d.valuesRemoved : null,
        }
        return `Column: ${describeColumnChange(entry)}`
      }
      return "Changed the list"
    }
  }
}
