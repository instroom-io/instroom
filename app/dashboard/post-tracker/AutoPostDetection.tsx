"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import Link from "next/link"
import {
  IconHash,
  IconAt,
  IconLoader2,
  IconSparkles,
  IconLock,
  IconRadar2,
  IconRefresh,
  IconBrandInstagram,
  IconBrandTiktok,
  IconClock,
  IconSettings,
} from "@tabler/icons-react"
import { Switch } from "@/components/ui/switch"
import { Button } from "@/components/ui/button"
import { DetectedPostsList, type DetectedPost } from "./DetectedPostsList"
import { invalidateInfluencerDerivedCaches } from "@/lib/cache-invalidation"
import {
  DEFAULT_IG_TIME, DEFAULT_TIKTOK_TIME, DEFAULT_TIMEZONE,
  SCHEDULE_TIME_OPTIONS, SCHEDULE_TIMEZONES, formatScheduleTime,
} from "@/lib/post-tracker/schedule"

type Quota = {
  apiRequests: number
  apiLimit: number
  postsImported: number
  postLimit: number
  exhausted: boolean
  resetsAt: string
}

/** Display-only. Entitlement is decided server-side from the user's existing
 *  subscription — this card never handles payment. */
const ADDON_PRICE = 19

/** Settings › Post Detection, where the brand-wide fields live (INS-018). */
export const detectionSettingsHref = (brandId: string) =>
  `/dashboard/settings/post-detection?brandId=${encodeURIComponent(brandId)}`

/**
 * Two views of the same brand-wide detection (INS-018):
 *   • without biId — Settings › Post Detection: the on/off switch, add-on
 *     unlock, brand account, hashtags, keyword and daily check times.
 *   • with biId    — one creator's Post tab: a one-line status, "Check now"
 *     for this creator, their detected posts and a link to the settings.
 */
export default function AutoPostDetectionCard({
  brandId,
  biId,
  onDetectedPost,
}: {
  brandId: string
  /** The creator whose Post tab this is. Omit for the brand settings page. */
  biId?: string
  /** Accepted for call-site compatibility; the gate is now the add-on, not the plan. */
  subscriptionStatus?: string
  /**
   * Called with the newest detected post whenever detection has one — on load
   * and after "Check now". The Post tab uses it to offer that URL to the Post
   * URL field. Purely a notification: this card performs no writes because of
   * it, and the detection flow is unchanged when no handler is passed.
   */
  onDetectedPost?: (post: DetectedPost) => void
}) {
  const [loading, setLoading] = useState(true)
  const [addonActive, setAddonActive] = useState<boolean | null>(null)
  /** Server-derived: subscription is paid but the entitlement isn't claimed yet. */
  const [canClaim, setCanClaim] = useState(false)
  const [quota, setQuota] = useState<Quota | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [hashtags, setHashtags] = useState("")
  const [mentions, setMentions] = useState("")
  // Brand's own Instagram account — posts that tag it are matched to influencers.
  const [instagramUsername, setInstagramUsername] = useState("")
  const [instagramFound, setInstagramFound] = useState(false)
  const [taggedLastError, setTaggedLastError] = useState<string | null>(null)
  // Keyword searched on TikTok (usually the brand name) — authors are matched.
  const [tiktokKeyword, setTiktokKeyword] = useState("")
  const [keywordLastError, setKeywordLastError] = useState<string | null>(null)
  // Daily schedule — one local time per platform, in the brand's timezone.
  const [igScheduleTime, setIgScheduleTime] = useState(DEFAULT_IG_TIME)
  const [tiktokScheduleTime, setTiktokScheduleTime] = useState(DEFAULT_TIKTOK_TIME)
  const [scheduleTimezone, setScheduleTimezone] = useState(DEFAULT_TIMEZONE)
  const [posts, setPosts] = useState<DetectedPost[]>([])
  const [postsHasMore, setPostsHasMore] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveMsg, setSaveMsg] = useState("")

  // Add-on unlock (no local checkout — the app's Pricing page owns payment)
  const [unlocking, setUnlocking] = useState(false)
  const [unlockError, setUnlockError] = useState("")

  // Manual "check now" run
  const [checking, setChecking] = useState(false)
  const [checkMsg, setCheckMsg] = useState("")

  const load = useCallback(() => {
    setLoading(true)
    fetch(`/api/post-tracker/detection?brandId=${encodeURIComponent(brandId)}${biId ? `&biId=${encodeURIComponent(biId)}` : ""}`)
      .then((r) => r.json())
      .then((data) => {
        setEnabled(data.enabled ?? false)
        setHashtags(data.hashtags ?? "")
        setMentions(data.mentions ?? "")
        setInstagramUsername(data.instagramUsername ?? "")
        setInstagramFound(Boolean(data.instagramAccountFound))
        setTaggedLastError(data.taggedLastError ?? null)
        setTiktokKeyword(data.tiktokKeyword ?? "")
        setKeywordLastError(data.keywordLastError ?? null)
        setIgScheduleTime(data.igScheduleTime ?? DEFAULT_IG_TIME)
        setTiktokScheduleTime(data.tiktokScheduleTime ?? DEFAULT_TIKTOK_TIME)
        setScheduleTimezone(data.scheduleTimezone ?? DEFAULT_TIMEZONE)
        setPosts(data.posts ?? [])
        setPostsHasMore(Boolean(data.postsHasMore))
        setAddonActive(Boolean(data.addonActive))
        setCanClaim(Boolean(data.canClaimAddon))
        setQuota(data.quota ?? null)
      })
      .catch(() => setAddonActive(false))
      .finally(() => setLoading(false))
  }, [brandId, biId])

  useEffect(() => {
    load()
  }, [load])

  // Hand the newest detected post up to the Post tab. `posts` is already
  // newest-first from the API, so [0] is the latest detection — no extra
  // request, no second source of truth. Keyed on the id so a poll that returns
  // the same post doesn't re-notify.
  const newest = posts[0]
  const notifiedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!newest || !onDetectedPost) return
    if (notifiedRef.current === newest.id) return
    notifiedRef.current = newest.id
    onDetectedPost(newest)
  }, [newest, onDetectedPost])

  /**
   * Leave for the app's existing Pricing page. `returnTo` carries the exact
   * Post tab URL so the user lands back where they started, and `ptAddon=1`
   * tells this card to claim the add-on on arrival.
   *
   * Declared before `patch` on purpose: `patch` lists it as a dependency, and a
   * dependency array is evaluated during render — referencing a `const`
   * declared further down would throw.
   */
  const goToPricing = useCallback(() => {
    const here = new URL(window.location.href)
    here.searchParams.set("ptAddon", "1")
    const returnTo = `${here.pathname}${here.search}`
    // NAVIGATION ONLY — no entitlement decision depends on this. It exists so
    // the success page can send the user back to the tab they started on. If it
    // is missing or storage is blocked, the add-on still unlocks itself from
    // server state (canClaimAddon) whenever the user reaches this card.
    try {
      window.sessionStorage.setItem("ptAddonReturnTo", returnTo)
    } catch {
      /* private mode — the query param still covers the direct path */
    }
    window.location.href = `/choose-plan?returnTo=${encodeURIComponent(returnTo)}`
  }, [])

  const patch = useCallback(
    async (body: Record<string, unknown>) => {
      setSaving(true)
      setSaveMsg("")
      try {
        const res = await fetch("/api/post-tracker/detection", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ brandId, biId, ...body }),
        })
        const data = await res.json()
        if (!res.ok) {
          // 402 = the server rejected the enable because the add-on isn't
          // active. Send the user to the app's Pricing page rather than
          // surfacing a bare error.
          if (res.status === 402 || data.addonRequired) {
            setAddonActive(false)
            goToPricing()
            return
          }
          throw new Error(data.error || "Failed to save")
        }
        setEnabled(data.enabled)
        setHashtags(data.hashtags ?? "")
        setMentions(data.mentions ?? "")
        setInstagramUsername(data.instagramUsername ?? "")
        setInstagramFound(Boolean(data.instagramAccountFound))
        setTaggedLastError(data.taggedLastError ?? null)
        setTiktokKeyword(data.tiktokKeyword ?? "")
        setKeywordLastError(data.keywordLastError ?? null)
        setIgScheduleTime(data.igScheduleTime ?? DEFAULT_IG_TIME)
        setTiktokScheduleTime(data.tiktokScheduleTime ?? DEFAULT_TIKTOK_TIME)
        setScheduleTimezone(data.scheduleTimezone ?? DEFAULT_TIMEZONE)
        setSaveMsg("Saved")
        setTimeout(() => setSaveMsg(""), 2000)
      } catch (err) {
        setSaveMsg(err instanceof Error && err.message ? err.message : "Failed to save")
      } finally {
        setSaving(false)
      }
    },
    [brandId, biId, goToPricing]
  )

  /**
   * Claim the add-on against the user's existing subscription, then switch
   * monitoring on. Used both after returning from checkout and when someone
   * already subscribed clicks unlock.
   */
  const claimAddon = useCallback(async (): Promise<boolean> => {
    setUnlocking(true)
    setUnlockError("")
    try {
      const res = await fetch("/api/post-tracker/addon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId }),
      })
      const data = await res.json()
      if (!res.ok || !data.activated) {
        // Not subscribed yet — this is the signal to go pay, not an error.
        if (res.status === 402 || data.subscriptionRequired) return false
        throw new Error(data.error || "Failed to unlock the add-on")
      }
      setAddonActive(true)
      setCanClaim(false)
      await patch({ enabled: true })
      load()
      return true
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : "Failed to unlock the add-on")
      return true // handled — don't also redirect
    } finally {
      setUnlocking(false)
    }
  }, [brandId, patch, load])

  /** Unlock button / toggle-on: claim if already subscribed, else go pay. */
  const handleUnlock = useCallback(async () => {
    if (await claimAddon()) return
    goToPricing()
  }, [claimAddon, goToPricing])

  function handleToggle(next: boolean) {
    if (next && !addonActive) {
      void handleUnlock()
      return
    }
    patch({ enabled: next })
  }

  // Self-unlock, driven entirely by server state.
  //
  // `canClaimAddon` comes from the API: the subscription is paid but the
  // entitlement row isn't active yet. That is exactly the post-checkout
  // condition, so no query param, cookie or sessionStorage breadcrumb is needed
  // to detect "just paid" — and it also repairs any workspace whose entitlement
  // was never claimed, however the user got there.
  //
  // Guarded by a ref so it runs once per mount rather than on every poll.
  const claimedRef = useRef(false)
  useEffect(() => {
    if (claimedRef.current || loading || !canClaim) return
    claimedRef.current = true
    void claimAddon().finally(() => {
      // Tidy the return marker out of the URL if checkout left one behind.
      const params = new URLSearchParams(window.location.search)
      if (params.has("ptAddon")) {
        params.delete("ptAddon")
        const qs = params.toString()
        window.history.replaceState({}, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`)
      }
    })
  }, [loading, canClaim, claimAddon])

  /**
   * Trigger a detection pass now. This is currently the ONLY way a pass runs:
   * the scheduled Vercel Cron was withdrawn (Hobby plan permits one run per
   * day, so a five-minute schedule is rejected at deploy time). It was already
   * the only path in local development, where a cron never fires at all.
   */
  const runNow = useCallback(async () => {
    setChecking(true)
    setCheckMsg("")
    try {
      const res = await fetch("/api/post-tracker/detection/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // biId: check only this influencer, on their own platform. Without
        // it (the settings page) the whole brand is checked.
        body: JSON.stringify(biId ? { brandId, biId } : { brandId }),
      })
      const data = await res.json()

      if (!res.ok) {
        setCheckMsg(data.error || "Detection failed")
        return
      }
      if (data.skipped) {
        setCheckMsg(data.reason || "A pass is already running")
        return
      }

      const s = data.summary ?? {}
      const where = data.scope
        ? `@${data.scope.handle} on ${data.scope.platform === "tiktok" ? "TikTok" : "Instagram"}`
        : "this workspace"
      const cost = typeof data.unitsUsed === "number" ? ` (${data.unitsUsed} credit${data.unitsUsed === 1 ? "" : "s"})` : ""
      setCheckMsg(
        s.postsImported > 0
          ? `Imported ${s.postsImported} new post${s.postsImported === 1 ? "" : "s"} for ${where}${cost}.`
          : s.apiCalls > 0
            ? `Checked ${where} — no new posts found${cost}.`
            : // Never leave the user with a silent success.
              `No requests were made. ${(s.skipped ?? []).concat(s.errors ?? []).join(" ") || "Nothing was due for polling."}`
      )
      if (data.quota) setQuota(data.quota)
      load()

      // An imported post now also moves the influencer to Posted server-side
      // (lib/post-tracker/monitor.ts applyDetectionToInfluencer), so the board
      // and every view derived from these rows is out of date. Marked stale
      // through the existing helper — data is kept, so nothing blanks out, and
      // the next read revalidates. Only on an actual import, so a check that
      // found nothing does not churn the caches.
      if ((s.postsImported ?? 0) > 0) {
        invalidateInfluencerDerivedCaches(brandId)
      }
    } catch {
      setCheckMsg("Detection failed — see server logs")
    } finally {
      setChecking(false)
    }
  }, [brandId, biId, load])

  const quotaReached = Boolean(quota?.exhausted)

  /**
   * Is there anything to look for?
   *
   * A pass with no hashtag and no mention cannot match a post — `matchPost`
   * (lib/post-tracker/monitor.ts) needs one of them — so it would spend an API
   * request to guarantee no result. "Check now" is gated on this rather than
   * left clickable and silently useless.
   */
  // Detection is Instagram brand posts (brand grid + influencer feeds) + TikTok keyword search (caption
  // matching is switched off in lib/post-tracker/monitor.ts), so the brand's
  // Instagram account and TikTok keyword are the inputs.
  const hasMonitoringInput = Boolean(instagramUsername.trim() || tiktokKeyword.trim())
  // Detection switched on with nothing to look for finds nothing, ever — so the
  // card would otherwise say "Monitoring enabled" while every creator quietly
  // drifts to No post (INS-012).
  const nothingToWatch = !instagramUsername.trim() && !hashtags.trim() && !tiktokKeyword.trim()

  if (biId) {
    return (
      <CreatorDetectionStatus
        brandId={brandId}
        biId={biId}
        loading={loading}
        addonActive={addonActive}
        enabled={enabled}
        nothingToWatch={nothingToWatch}
        hasMonitoringInput={hasMonitoringInput}
        checking={checking}
        quotaReached={quotaReached}
        checkMsg={checkMsg}
        onCheckNow={() => void runNow()}
        posts={posts}
        postsHasMore={postsHasMore}
      />
    )
  }

  return (
    <div className="rounded-xl border border-gray-100 bg-white">
      <div className="flex items-center gap-2.5 px-4 py-3 border-b border-gray-100">
        <div className="w-8 h-8 rounded-lg bg-[#0F6B3E]/10 flex items-center justify-center flex-shrink-0">
          <IconRadar2 size={16} className="text-[#0F6B3E]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] font-semibold text-gray-900">Automatic Post Detection</span>
            {/* Same badge geometry and colours as before — label only. */}
            <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wide bg-[#fff8e1] text-[#854F0B] rounded-full px-1.5 py-0.5">
              <IconSparkles size={9} />
              Add-on
            </span>
          </div>
          <div className="text-[11px] text-gray-400">Detects Instagram and TikTok posts that tag your brand, use its hashtags or mention it</div>
        </div>
        {/* Always rendered: flipping it on without the add-on sends the user to
            the Pricing page rather than hiding the control. */}
        <Switch
          checked={enabled}
          disabled={loading || saving || unlocking}
          onCheckedChange={handleToggle}
          aria-label="Enable automatic post detection for this workspace"
          title="Turns Automatic Post Detection on or off for every influencer of this workspace"
        />
      </div>

      {loading && addonActive === null && (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-gray-400">
          <IconLoader2 size={14} className="animate-spin" />
          Checking access…
        </div>
      )}

      {!loading && addonActive === false && (
        <div className="flex flex-col items-center text-center gap-2 px-4 py-7">
          <div className="w-9 h-9 rounded-full bg-gray-100 flex items-center justify-center">
            <IconLock size={16} className="text-gray-400" />
          </div>
          <p className="text-xs font-medium text-gray-700">Add-on required</p>
          <p className="text-[11px] text-gray-400 max-w-[240px]">
            Automatic Post Detection is a Post Tracker add-on. Unlock it to find Instagram posts that tag your
            brand and pull them into the tracker.
          </p>
          {unlockError && <p className="text-[11px] text-red-600 max-w-[240px]">{unlockError}</p>}
          <Button
            size="sm"
            onClick={() => void handleUnlock()}
            disabled={unlocking}
            className="mt-1 bg-[#0F6B3E] hover:bg-[#0a5a2f] text-xs h-8"
          >
            {unlocking ? (
              <>
                <IconLoader2 size={13} className="animate-spin mr-1" />
                Unlocking…
              </>
            ) : (
              <>Unlock add-on — ${ADDON_PRICE}</>
            )}
          </Button>
        </div>
      )}

      {addonActive === true && (
        <div className="p-4 flex flex-col gap-3.5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-gray-400">
              <IconLoader2 size={14} className="animate-spin" />
              Loading…
            </div>
          ) : (
            <>
              {/* What to look for comes FIRST, and stays editable whether or
                  not monitoring is on. Detection has nothing to match without
                  at least one of these, so asking for them before the toggle
                  and before "Check now" is the order the feature actually
                  works in. They were below the status row and disabled until
                  `enabled`, which meant the toggle had to be flipped before the
                  thing it needs could be typed. */}
              <div className="flex flex-col gap-1">
                <label className="flex items-center gap-1 text-[11px] font-semibold text-gray-500">
                  <IconBrandInstagram size={12} />
                  Brand Instagram account
                </label>
                <input
                  className="w-full text-xs px-2.5 py-2 rounded-lg border border-gray-200 bg-gray-50 text-gray-900 outline-none focus:border-[#0F6B3E]/40 focus:bg-white transition-colors"
                  placeholder="@yourbrand"
                  value={instagramUsername}
                  onChange={(e) => setInstagramUsername(e.target.value)}
                  onBlur={() => patch({ instagramUsername })}
                />
                <p className="text-[10px] text-gray-400">
                  {taggedLastError
                    ? <span className="text-red-600">{taggedLastError}</span>
                    : instagramUsername.trim() && instagramFound
                      ? "Account found. The newest posts that tag it are matched to your Instagram influencers in Delivered or Posted."
                      : "The newest Instagram posts that tag this account are matched to your influencers automatically."}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <label className="flex items-center gap-1 text-[11px] font-semibold text-gray-500">
                  <IconHash size={12} />
                  Instagram hashtags
                </label>
                <input
                  className="w-full text-xs px-2.5 py-2 rounded-lg border border-gray-200 bg-gray-50 text-gray-900 outline-none focus:border-[#0F6B3E]/40 focus:bg-white transition-colors"
                  placeholder="#brandname, #campaign2026"
                  value={hashtags}
                  onChange={(e) => setHashtags(e.target.value)}
                  onBlur={() => patch({ hashtags })}
                />
                <p className="text-[10px] text-gray-400">
                  Instagram posts from the last month with these hashtags (up to 3, one credit each) are matched to your
                  Instagram influencers too, even when they don&apos;t tag your account. Search is best-effort.
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <label className="flex items-center gap-1 text-[11px] font-semibold text-gray-500">
                  <IconBrandTiktok size={12} />
                  <IconBrandInstagram size={12} />
                  Brand keyword
                </label>
                <input
                  className="w-full text-xs px-2.5 py-2 rounded-lg border border-gray-200 bg-gray-50 text-gray-900 outline-none focus:border-[#0F6B3E]/40 focus:bg-white transition-colors"
                  placeholder="yourbrand"
                  value={tiktokKeyword}
                  onChange={(e) => setTiktokKeyword(e.target.value)}
                  onBlur={() => patch({ tiktokKeyword })}
                />
                <p className="text-[10px] text-gray-400">
                  {keywordLastError
                    ? <span className="text-red-600">{keywordLastError}</span>
                    : "TikTok videos and Instagram reels that mention this keyword (usually your brand name) are matched to your influencers in Delivered or Posted — via TikTok search, Instagram reel search and each influencer's own TikTok feed."}
                </p>
              </div>
              {/* Daily schedule — brand-wide, like every field above. The cron
                  ticks every ~15 min and runs each platform once a day on the
                  first tick after its time (lib/post-tracker/schedule.ts). */}
              <div className="flex flex-col gap-1">
                <label className="flex items-center gap-1 text-[11px] font-semibold text-gray-500">
                  <IconClock size={12} />
                  Daily check
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-gray-400">Instagram</span>
                    <select
                      className="w-full text-xs px-2 py-2 rounded-lg border border-gray-200 bg-gray-50 text-gray-900 outline-none focus:border-[#0F6B3E]/40 focus:bg-white transition-colors"
                      value={igScheduleTime}
                      onChange={(e) => { setIgScheduleTime(e.target.value); patch({ igScheduleTime: e.target.value }) }}
                    >
                      {SCHEDULE_TIME_OPTIONS.map((t) => <option key={t} value={t}>{formatScheduleTime(t)}</option>)}
                    </select>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-gray-400">TikTok</span>
                    <select
                      className="w-full text-xs px-2 py-2 rounded-lg border border-gray-200 bg-gray-50 text-gray-900 outline-none focus:border-[#0F6B3E]/40 focus:bg-white transition-colors"
                      value={tiktokScheduleTime}
                      onChange={(e) => { setTiktokScheduleTime(e.target.value); patch({ tiktokScheduleTime: e.target.value }) }}
                    >
                      {SCHEDULE_TIME_OPTIONS.map((t) => <option key={t} value={t}>{formatScheduleTime(t)}</option>)}
                    </select>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-gray-400">Timezone</span>
                    <select
                      className="w-full text-xs px-2 py-2 rounded-lg border border-gray-200 bg-gray-50 text-gray-900 outline-none focus:border-[#0F6B3E]/40 focus:bg-white transition-colors"
                      value={scheduleTimezone}
                      onChange={(e) => { setScheduleTimezone(e.target.value); patch({ scheduleTimezone: e.target.value }) }}
                    >
                      {(SCHEDULE_TIMEZONES as readonly string[]).includes(scheduleTimezone) ? null : (
                        <option value={scheduleTimezone}>{scheduleTimezone}</option>
                      )}
                      {SCHEDULE_TIMEZONES.map((z) => <option key={z} value={z}>{z.replace("_", " ")}</option>)}
                    </select>
                  </div>
                </div>
                <p className="text-[10px] text-gray-400">
                  Checked automatically every day — Instagram at {formatScheduleTime(igScheduleTime)}, TikTok at{" "}
                  {formatScheduleTime(tiktokScheduleTime)} ({scheduleTimezone.replace("_", " ")}), within about 15 minutes.
                  Applies to every influencer of this workspace.
                </p>
              </div>
              {/* The mention input belongs to caption matching, which is
                  switched off (CAPTION_DETECTION_ENABLED in
                  lib/post-tracker/monitor.ts). Kept, hidden, so turning it back
                  on is a one-line change. */}
              <div className="hidden grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label className="flex items-center gap-1 text-[11px] font-semibold text-gray-500">
                    <IconAt size={12} />
                    Mentions monitored
                  </label>
                  <input
                    className="w-full text-xs px-2.5 py-2 rounded-lg border border-gray-200 bg-gray-50 text-gray-900 outline-none focus:border-[#0F6B3E]/40 focus:bg-white transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                    placeholder="@yourbrand"
                    value={mentions}
                    onChange={(e) => setMentions(e.target.value)}
                    onBlur={() => patch({ mentions })}
                  />
                </div>
              </div>
              {saveMsg && <div className="text-[10px] text-gray-400">{saveMsg}</div>}

              {enabled && nothingToWatch && (
                <div role="alert" className="rounded-lg bg-[#fff8e1] border border-[#f5e2b0] px-3 py-2">
                  <p className="text-[11px] font-semibold text-[#854F0B]">Detection has nothing to watch.</p>
                  <p className="text-[10px] text-[#8a6520]">
                    Add your brand account or a hashtag above. Until then no posts are found, and creators move to No post after 10 days in Delivered.
                  </p>
                </div>
              )}

              <div className="flex items-center gap-2 text-[11px] font-medium">
                <span className={`h-1.5 w-1.5 rounded-full ${enabled ? (nothingToWatch ? "bg-amber-400" : "bg-[#1FAE5B]") : "bg-gray-300"}`} />
                {/* Deliberately does NOT say "active"/"running": there is no
                    scheduled job behind this today (see
                    app/api/cron/post-detection/route.ts). "Enabled" describes
                    the saved config; detection only happens on "Check now". */}
                <span className={enabled ? (nothingToWatch ? "text-[#854F0B]" : "text-[#0F6B3E]") : "text-gray-400"}>
                  {enabled ? (nothingToWatch ? "Monitoring on, but nothing to watch" : "Monitoring enabled for this workspace") : "Monitoring off for this workspace"}
                </span>
                {enabled && (
                  <button
                    type="button"
                    onClick={() => void runNow()}
                    disabled={checking || quotaReached || !hasMonitoringInput}
                    title={
                      !hasMonitoringInput
                        ? "Add the brand's Instagram account or TikTok keyword first — a check has nothing to match without one"
                        : undefined
                    }
                    className="ml-auto inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-[10px] font-medium text-gray-600 transition-colors hover:bg-gray-50 disabled:opacity-50"
                  >
                    {checking ? <IconLoader2 size={11} className="animate-spin" /> : <IconRefresh size={11} />}
                    {checking ? "Checking…" : "Check now"}
                  </button>
                )}
              </div>

              {/* Automatic runs come from an external cron (InterServer
                  DirectAdmin, every ~15 min) calling /api/cron/post-detection,
                  which runs each platform at the brand's daily time above. */}
              {enabled && (
                <div className="text-[10px] text-gray-400">
                  Runs automatically at the daily times above. Use &ldquo;Check now&rdquo; to look for new posts right away.
                </div>
              )}

              {checkMsg && <div className="text-[10px] text-gray-500">{checkMsg}</div>}

              {/* Testing quota. Replaced by real entitlements later; the shape
                  comes straight from the API so this needs no change then. */}
              {quota && (
                quotaReached ? (
                  <div className="rounded-lg bg-[#fff8e1] border border-[#f5e2b0] px-3 py-2">
                    <p className="text-[11px] font-semibold text-[#854F0B]">Daily testing limit reached.</p>
                    <p className="text-[10px] text-[#8a6520]">
                      You can run another check after the quota resets
                      {quota.resetsAt ? ` at ${new Date(quota.resetsAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : ""}.
                    </p>
                  </div>
                ) : null
              )}

            </>
          )}
        </div>
      )}

    </div>
  )
}

/**
 * The creator's Post tab: brand settings are NOT edited here (INS-018), so it
 * can't be confused with this creator's own Save Changes. One status line,
 * "Check now" for this creator, their detected posts, and a link to Settings.
 */
function CreatorDetectionStatus({
  brandId, biId, loading, addonActive, enabled, nothingToWatch, hasMonitoringInput,
  checking, quotaReached, checkMsg, onCheckNow, posts, postsHasMore,
}: {
  brandId: string
  biId: string
  loading: boolean
  addonActive: boolean | null
  enabled: boolean
  nothingToWatch: boolean
  hasMonitoringInput: boolean
  checking: boolean
  quotaReached: boolean
  checkMsg: string
  onCheckNow: () => void
  posts: DetectedPost[]
  postsHasMore: boolean
}) {
  const state = addonActive === false
    ? { dot: "bg-gray-300", text: "text-gray-500", label: "Off — Automatic Post Detection is an add-on" }
    : !enabled
      ? { dot: "bg-gray-300", text: "text-gray-500", label: "Monitoring off for this workspace" }
      : nothingToWatch
        ? { dot: "bg-amber-400", text: "text-[#854F0B]", label: "On, but nothing to watch: add your brand account or a hashtag" }
        : { dot: "bg-[#1FAE5B]", text: "text-[#0F6B3E]", label: "Monitoring on for this workspace" }

  return (
    <div className="rounded-xl border border-gray-100 bg-white">
      <div className="flex items-center gap-2.5 px-4 py-3">
        <div className="w-8 h-8 rounded-lg bg-[#0F6B3E]/10 flex items-center justify-center flex-shrink-0">
          <IconRadar2 size={16} className="text-[#0F6B3E]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-gray-900">Automatic Post Detection</div>
          {loading && addonActive === null ? (
            <div className="flex items-center gap-1.5 text-[11px] text-gray-400">
              <IconLoader2 size={11} className="animate-spin" /> Loading…
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-[11px] font-medium">
              <span className={`h-1.5 w-1.5 rounded-full flex-shrink-0 ${state.dot}`} />
              <span className={state.text}>{state.label}</span>
            </div>
          )}
        </div>
        {enabled && addonActive && (
          <button
            type="button"
            onClick={onCheckNow}
            disabled={checking || quotaReached || !hasMonitoringInput}
            title={!hasMonitoringInput ? "Add the brand's Instagram account or keyword in Settings first" : "Look for new posts by this creator now"}
            className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-[10px] font-medium text-gray-600 transition-colors hover:bg-gray-50 disabled:opacity-50 flex-shrink-0"
          >
            {checking ? <IconLoader2 size={11} className="animate-spin" /> : <IconRefresh size={11} />}
            {checking ? "Checking…" : "Check now"}
          </button>
        )}
      </div>

      <div className="px-4 pb-3 flex flex-col gap-2">
        <Link
          href={detectionSettingsHref(brandId)}
          className="inline-flex items-center gap-1 self-start text-[11px] font-medium text-[#0F6B3E] hover:underline"
        >
          <IconSettings size={12} />
          Edit detection settings →
        </Link>
        <p className="text-[10px] text-gray-400">
          Brand account, hashtags, keyword and daily check times are set once for the whole brand in Settings › Post Detection.
        </p>
        {checkMsg && <div className="text-[10px] text-gray-500">{checkMsg}</div>}
        {quotaReached && (
          <div className="text-[10px] text-[#854F0B]">Daily testing limit reached. Try again after the quota resets.</div>
        )}

        {addonActive && (
          <div className="flex flex-col gap-1.5 pt-1">
            <div className="text-[11px] font-semibold text-gray-500">Recently detected posts</div>
            <DetectedPostsList
              brandId={brandId}
              biId={biId}
              enabled={enabled}
              initialPosts={posts}
              initialHasMore={postsHasMore}
              loading={loading}
            />
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Post Tracker board banner (INS-018): detection is switched on but has no
 * brand account, hashtag or keyword, so it can never find a post and every
 * creator drifts to No post. Shown on the board, not only inside a creator.
 */
export function DetectionNothingToWatchBanner({ brandId }: { brandId: string }) {
  const [show, setShow] = useState(false)
  useEffect(() => {
    let cancelled = false
    fetch(`/api/post-tracker/detection?brandId=${encodeURIComponent(brandId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d) return
        const empty = !String(d.instagramUsername ?? "").trim() && !String(d.hashtags ?? "").trim() && !String(d.tiktokKeyword ?? "").trim()
        setShow(Boolean(d.enabled) && empty)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [brandId])

  if (!show) return null
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-[#f5e2b0] bg-[#fff8e1] px-4 py-2.5">
      <IconRadar2 size={16} className="text-[#854F0B] flex-shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-semibold text-[#854F0B]">Post detection has nothing to watch.</p>
        <p className="text-[11px] text-[#8a6520]">
          Add your brand account or a hashtag. Until then no posts are found, and creators move to No post after 10 days in Delivered.
        </p>
      </div>
      <Link href={detectionSettingsHref(brandId)} className="text-[12px] font-semibold text-[#0F6B3E] hover:underline whitespace-nowrap">
        Edit detection settings →
      </Link>
    </div>
  )
}
