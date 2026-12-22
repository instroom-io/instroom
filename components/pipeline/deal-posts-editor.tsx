"use client"

// Platforms + "How many posts?" by format (INS-042 + INS-036). Used by the
// Deal Agreed pop-up and by Post Tracker's "Edit deal".

import { IconMinus, IconPlus } from "@tabler/icons-react"
import {
  DEAL_PLATFORMS, MAX_PER_FORMAT, dealTotal, dealTotalLine, formatCount, platformsMissingPosts,
  type DealInput, type DealPlatformId,
} from "@/lib/deal-posts"

/** Why "Move to Post Tracker" / "Save" is blocked, or null. */
export function dealBlockReason(value: DealInput, needsPosts: boolean): string | null {
  if (value.platforms.length === 0) return "Pick at least one platform to continue"
  if (needsPosts && platformsMissingPosts(value).length > 0) return "Pick at least one format on each platform to continue"
  return null
}

export function DealPostsEditor({
  value, onChange, needsPosts, ugc, profilePlatform = null,
}: {
  value: DealInput
  onChange: (next: DealInput) => void
  /** False for Seeding (Gifting – No Obligation): no post is owed. */
  needsPosts: boolean
  /** UGC counts content pieces, posted or not. */
  ugc: boolean
  /** The platform of the creator's profile, marked "creator profile" (INS-042). */
  profilePlatform?: DealPlatformId | null
}) {
  const togglePlatform = (id: DealPlatformId) => {
    const on = value.platforms.includes(id)
    const platforms = on ? value.platforms.filter((p) => p !== id) : DEAL_PLATFORMS.map((p) => p.id).filter((p) => p === id || value.platforms.includes(p))
    onChange({ ...value, platforms })
  }
  const setCount = (platform: string, format: string, n: number) => {
    const clamped = Math.max(0, Math.min(MAX_PER_FORMAT, n))
    onChange({ ...value, posts: { ...value.posts, [platform]: { ...(value.posts[platform] ?? {}), [format]: clamped } } })
  }
  const missing = new Set(needsPosts ? platformsMissingPosts(value) : [])

  return (
    <>
      <div className="px-4 sm:px-6 pt-2 pb-4">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Platforms</p>
        <div className="flex flex-wrap gap-2">
          {DEAL_PLATFORMS.map((p) => {
            const on = value.platforms.includes(p.id)
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => togglePlatform(p.id)}
                aria-pressed={on}
                className={`px-3 h-8 rounded-lg border text-xs font-medium transition ${
                  on ? "border-green-500 bg-green-50 text-green-700" : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
                }`}
              >
                {on ? "✓ " : ""}{p.label}
                {p.id === profilePlatform && (
                  <span className={`ml-1.5 text-[10px] font-normal ${on ? "text-green-600" : "text-gray-400"}`}>· creator profile</span>
                )}
              </button>
            )
          })}
        </div>
        <p className="text-[11px] text-gray-400 mt-2">Where the creator will post. Tick more than one for cross-posting. Pick at least one.</p>
      </div>

      {needsPosts && value.platforms.length > 0 && (
        <div className="px-4 sm:px-6 pt-2 pb-4">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">
            {ugc ? "How many posts or content pieces?" : "How many posts?"}
          </p>
          <div className="flex flex-col gap-2">
            {DEAL_PLATFORMS.filter((p) => value.platforms.includes(p.id)).map((p) => (
              <div
                key={p.id}
                className={`flex flex-col sm:flex-row sm:items-center gap-2 px-3 py-2.5 bg-white border rounded-lg ${missing.has(p.id) ? "border-amber-300" : "border-gray-200"}`}
              >
                <span className="text-xs font-semibold text-gray-700 sm:w-20 shrink-0">{p.label}</span>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {p.formats.map((f) => {
                    const n = formatCount(value.posts, p.id, f.id)
                    return (
                      <div key={f.id} className="flex items-center gap-1.5">
                        <span className={`text-[11px] ${n > 0 ? "text-gray-800 font-medium" : "text-gray-500"}`}>{f.label}</span>
                        <button
                          type="button"
                          aria-label={`Fewer ${p.label} ${f.plural}`}
                          onClick={() => setCount(p.id, f.id, n - 1)}
                          disabled={n === 0}
                          className="w-6 h-6 flex items-center justify-center rounded-md border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-30"
                        >
                          <IconMinus size={12} />
                        </button>
                        <span className="w-5 text-center text-xs font-semibold text-gray-800 tabular-nums">{n}</span>
                        <button
                          type="button"
                          aria-label={`More ${p.label} ${f.plural}`}
                          onClick={() => setCount(p.id, f.id, n + 1)}
                          disabled={n >= MAX_PER_FORMAT}
                          className="w-6 h-6 flex items-center justify-center rounded-md border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-30"
                        >
                          <IconPlus size={12} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
          <p className={`text-[11px] mt-2 ${dealTotal(value) > 0 ? "text-gray-700 font-medium" : "text-gray-400"}`}>
            {dealTotalLine(value, ugc)}
          </p>
          <p className="text-[11px] text-gray-400 mt-1">
            {ugc
              ? "Each piece of content counts once delivered, posted or not."
              : "Each Story frame counts as 1. Post Tracker moves the creator to Completed once every post is in."}
          </p>
        </div>
      )}
      {!needsPosts && (
        <p className="px-4 sm:px-6 pb-4 text-[11px] text-gray-500">No post required for this collaboration type.</p>
      )}
    </>
  )
}
