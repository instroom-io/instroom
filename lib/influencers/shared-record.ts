// lib/influencers/shared-record.ts
//
// Rules for the shared Influencer row (one per handle+platform, used by every
// workspace and searched by Influencer Discovery). Pure, so
// scripts/check-shared-influencer.mjs can run them.

/**
 * The only Influencer row that taking a creator off a list may delete: a blank
 * draft. A real creator stays, or they would vanish from Discovery for everyone.
 */
export const draftRowOnly = (id: string) => ({ id, is_draft: true })

const REPLACED = ["full_name", "email", "bio", "social_link"] as const
// Discovery filters on these, so a stored value is kept.
const FILLED = ["location", "gender", "niche"] as const
const COUNTS = ["follower_count", "avg_likes", "avg_comments", "avg_views"] as const

type TextField = (typeof REPLACED)[number] | (typeof FILLED)[number]
type MetricField = (typeof COUNTS)[number] | "engagement_rate"

/**
 * A finite, non-negative number, or null. Numeric strings ("2.5", "5200")
 * count too: the app's own sheet sends some metrics as strings, and the create
 * route has always passed those through.
 */
export function num(v: unknown): number | null {
  const n = typeof v === "string" && /^\s*\d+(\.\d+)?\s*%?\s*$/.test(v) ? parseFloat(v) : v
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null
}

export function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null
}

/**
 * What an add writes onto a row that already exists. A value the add did not
 * bring always leaves the stored one alone.
 *
 * `replaceProfile`: nobody lists this creator, so new profile details win.
 * Otherwise only blanks are filled — never replace what a team typed in.
 * `zeroIsBlank`: the sheet and CSV import send 0 for a metric they don't have.
 */
export function sharedRowUpdate(
  stored: Partial<Record<TextField, string | null>>,
  input: Partial<Record<TextField | MetricField, unknown>>,
  opts: { replaceProfile: boolean; zeroIsBlank: boolean }
): Partial<Record<TextField, string> & Record<MetricField, number>> {
  const update: Partial<Record<TextField, string> & Record<MetricField, number>> = {}
  const metric = (key: MetricField) => {
    const n = num(input[key])
    return n === 0 && opts.zeroIsBlank ? null : n
  }
  for (const key of COUNTS) {
    const n = metric(key)
    if (n !== null) update[key] = Math.round(n)
  }
  const rate = metric("engagement_rate")
  if (rate !== null) update.engagement_rate = rate

  for (const key of [...REPLACED, ...FILLED]) {
    const incoming = text(input[key])
    const replace = opts.replaceProfile && (REPLACED as readonly string[]).includes(key)
    if (incoming && (replace || !stored[key])) update[key] = incoming
  }
  return update
}
