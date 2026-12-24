// ─── Column history (Influencers List custom columns) ────────────────────────
// Every add, change and removal of a custom column is written to ActivityLog
// (entity_type "custom_field"), so the team can see who changed the sheet's
// columns and when, instead of guessing as with a shared spreadsheet.

export const COLUMN_ACTIONS = {
  added: "column.added",
  updated: "column.updated",
  removed: "column.removed",
} as const

export type ColumnAction = (typeof COLUMN_ACTIONS)[keyof typeof COLUMN_ACTIONS]

export type ColumnSnapshot = {
  name: string
  type: string
  group: string
  options: string[]
}

export const COLUMN_TYPE_LABELS: Record<string, string> = {
  text: "Text",
  number: "Number",
  dropdown: "Dropdown",
  "multi-select": "Multi-select",
  date: "Date",
  boolean: "Checkbox",
  url: "Link",
}

/** The parts of a column worth recording; stable key order so snapshots compare. */
export function columnSnapshot(f: {
  field_name: string
  field_type: string
  field_options: unknown
  validation_rules: unknown
}): ColumnSnapshot {
  const rules = (f.validation_rules ?? {}) as { assignedGroup?: string }
  return {
    name: f.field_name,
    type: f.field_type,
    group: rules.assignedGroup ?? "Influencer Details",
    options: Array.isArray(f.field_options) ? f.field_options.filter((o): o is string => typeof o === "string") : [],
  }
}

export type ColumnHistoryEntry = {
  id: string
  action: ColumnAction
  at: string
  by: string
  column: ColumnSnapshot | null
  before: ColumnSnapshot | null
  valuesRemoved: number | null
}

/** One line describing what changed, e.g. "Renamed “Tier” to “Creator tier”". */
export function describeColumnChange(e: ColumnHistoryEntry): string {
  const name = e.column?.name ?? "a column"
  if (e.action === COLUMN_ACTIONS.added) {
    const type = e.column ? COLUMN_TYPE_LABELS[e.column.type] ?? e.column.type : ""
    return `Added “${name}”${type ? ` (${type}` : ""}${e.column ? ` · ${e.column.group})` : ""}`
  }
  if (e.action === COLUMN_ACTIONS.removed) {
    const n = e.valuesRemoved ?? 0
    return `Removed “${name}”${n > 0 ? ` and ${n} value${n === 1 ? "" : "s"} in it` : ""}`
  }
  const b = e.before
  const a = e.column
  if (!b || !a) return `Changed “${name}”`
  const parts: string[] = []
  if (b.name !== a.name) parts.push(`renamed “${b.name}” to “${a.name}”`)
  if (b.type !== a.type) parts.push(`type ${COLUMN_TYPE_LABELS[b.type] ?? b.type} → ${COLUMN_TYPE_LABELS[a.type] ?? a.type}`)
  if (b.group !== a.group) parts.push(`moved to ${a.group}`)
  if (JSON.stringify(b.options) !== JSON.stringify(a.options)) parts.push("changed its options")
  if (parts.length === 0) return `Changed “${name}”`
  const text = parts.join(", ")
  return b.name !== a.name ? text.charAt(0).toUpperCase() + text.slice(1) : `Changed “${name}”: ${text}`
}
