"use client"
// app/dashboard/settings/billing/page.tsx

import { Suspense, useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { CreditCard, AlertCircle, ArrowRight } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { SettingsSkeleton } from "@/components/shared/skeletons"
import { fetchCached, getCachedData, useRestoredCache } from "@/lib/data-cache"
import { claimPaidSetup, isPaidReturn, sharedWorkspace, type SetupBrand } from "@/lib/paid-setup"

export default function BillingPage() {
  return (
    <Suspense fallback={<SettingsSkeleton sections={[{ fields: 2 }, { rows: 1 }, { rows: 3 }]} label="Loading billing…" />}>
      <BillingPageInner />
    </Suspense>
  )
}

function BillingPageInner() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const brandId = useSearchParams().get("brandId")
  const [brands, setBrands] = useState<{ id: string; name: string; isOwner: boolean }[]>(
    getCachedData<{ brands?: { id: string; name: string; isOwner: boolean }[] }>("/api/brand/list")?.brands ?? []
  )
  const sharedBrand = brands.find((b) => b.id === brandId && !b.isOwner) ?? null
  // Invited only, owns none.
  const memberOnly = brands.length > 0 && brands.every((b) => !b.isOwner)

  const cachedCheck = session?.user?.id
    ? getCachedData<any>(`/api/subscription/check?user=${session.user.id}`)
    : undefined

  const [subscription, setSubscription] = useState<any>(cachedCheck?.subscription ?? null)
  const [billing, setBilling] = useState<{ provider: string | null; manageUrl: string | null } | null>(
    cachedCheck?.billing ?? null
  )
  const billedByShopify = billing?.provider === "shopify"
  const billedByPolar = billing?.provider === "polar"
  const [portalLoading, setPortalLoading] = useState(false)
  const [portalError, setPortalError] = useState<string | null>(null)
  const [justPaid, setJustPaid] = useState(false)
  const linkedPlan = useSearchParams().get("linked")

  const openPortal = async () => {
    setPortalError(null)
    setPortalLoading(true)
    try {
      const r = await fetch("/api/polar/portal", { method: "POST" })
      const d = await r.json()
      if (!r.ok || !d.url) throw new Error(d.error || "Couldn't open billing. Please try again.")
      window.location.href = d.url
    } catch (e) {
      setPortalError(e instanceof Error ? e.message : "Couldn't open billing. Please try again.")
      setPortalLoading(false)
    }
  }
  const [subscriptionLoaded, setSubscriptionLoaded] = useState(cachedCheck !== undefined)
  // Seeded from the shared cache — a revisit renders the real figures rather
  // than the "loading" placeholders while they revalidate.
  const cachedUsage = getCachedData<{ brandCount?: number }>("/api/user/brand-usage")

  const [brandCount, setBrandCount] = useState<number>(cachedUsage?.brandCount ?? 0)

  const subscriptionKey = session?.user?.id
    ? `/api/subscription/check?user=${session.user.id}`
    : null

  const fetchSubscription = (force = false) => {
    if (!session?.user?.id || !subscriptionKey) return
    fetchCached<any>(subscriptionKey, async () => {
      const r = await fetch("/api/subscription/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: session.user.id }),
      })
      if (!r.ok) throw new Error(`Request failed (${r.status})`)
      return r.json()
    }, { force })
      .then((d) => { setSubscription(d.subscription); setBilling(d.billing ?? null) })
      .catch(() => {})
      .finally(() => setSubscriptionLoaded(true))
  }

  // Persisted payloads arrive after mount — the initializers above must keep
  // returning undefined during hydration, or the server's placeholders and the
  // client's real figures disagree. Each existing fetch below still runs.
  useRestoredCache<any>(
    subscriptionKey,
    (data) => { setSubscription(data?.subscription ?? null); setBilling(data?.billing ?? null); setSubscriptionLoaded(true) }
  )
  useRestoredCache<{ brandCount?: number }>("/api/user/brand-usage", (data) => {
    setBrandCount(data?.brandCount ?? 0)
  })

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login")
      return
    }
    if (status !== "authenticated" || !session?.user?.id) return
    fetchSubscription()
  }, [status, session?.user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Back from Polar checkout: the webhook may land a few seconds later.
  useEffect(() => {
    if (status !== "authenticated" || !session?.user?.id) return
    const q = new URLSearchParams(window.location.search)
    if (q.get("linked")) {
      fetchSubscription(true)
      return
    }
    if (q.get("checkout") !== "success") return
    setJustPaid(true)
    const timers = [0, 3000, 8000, 15000].map((ms) => setTimeout(() => fetchSubscription(true), ms))
    return () => timers.forEach(clearTimeout)
  }, [status, session?.user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!session?.user?.id) return
    fetchCached<{ brands?: { id: string; name: string; isOwner: boolean }[] }>("/api/brand/list", async () => {
      const r = await fetch("/api/brand/list")
      if (!r.ok) throw new Error(`Request failed (${r.status})`)
      return r.json()
    })
      .then((d) => setBrands(d?.brands ?? []))
      .catch(() => {})
  }, [session?.user?.id])

  useEffect(() => {
    if (!session?.user?.id) return
    fetchCached<any>("/api/user/brand-usage", async () => {
      const r = await fetch("/api/user/brand-usage")
      if (!r.ok) throw new Error(`Request failed (${r.status})`)
      return r.json()
    })
      .then((d) => setBrandCount(d.brandCount || 0))
      .catch(() => {})
  }, [session?.user?.id])

  // Just paid, plan active, owns no workspace: go and create one.
  const paidPlanActive = !!subscription?.plan?.name && subscription.plan.name.toLowerCase() !== "basic"
  useEffect(() => {
    if (!session?.user?.id || !paidPlanActive || !isPaidReturn(window.location.search)) return
    let cancelled = false
    fetchCached<{ brands?: SetupBrand[] }>("/api/brand/list", async () => {
      const r = await fetch("/api/brand/list")
      if (!r.ok) throw new Error(`Request failed (${r.status})`)
      return r.json()
    }, { force: true })
      .then((d) => {
        if (cancelled || !d?.brands || d.brands.some((b) => b.isOwner)) return
        if (!claimPaidSetup(window.location.search)) return
        const shared = sharedWorkspace(d.brands)
        router.replace(`/dashboard/brand/create?paid=1${shared ? `&brandId=${encodeURIComponent(shared.id)}` : ""}`)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [session?.user?.id, paidPlanActive, router])

  const planColors: Record<string, string> = {
    basic: "bg-gray-100 text-gray-700",
    solo: "bg-stone-100 text-stone-700",
    team: "bg-emerald-50 text-emerald-800",
    agency: "bg-amber-50 text-amber-800",
  }
  const planName = subscription?.plan?.name?.toLowerCase() || "basic"
  const planLabel =
    ({ basic: "Basic", solo: "Solo", team: "Team", agency: "Agency" } as Record<string, string>)[planName] ||
    planName.charAt(0).toUpperCase() + planName.slice(1)
  const planColor = planColors[planName] || planColors.basic
  const isFreePlan = planName === "basic"
  const shopifyManageUrl = billedByShopify ? billing?.manageUrl ?? null : null

  function usageRows() {
    const maxBrands = subscription?.plan?.max_brands || subscription?.plan?.included_brands
    const seatCount = subscription?.seat_count ?? 1

    const brandsUnlimited = maxBrands === null || maxBrands > 100

    return [
      { label: "Workspaces", used: brandCount, max: brandsUnlimited ? null : maxBrands },
      // Team members are unlimited on every plan.
      { label: "Team members", used: seatCount, max: null },
    ]
  }

  // Single gate: wait for session AND every fetch this page depends on
  // before rendering anything, same pattern as the other settings pages.
  const allLoaded = subscriptionLoaded

  if (status === "loading" || !allLoaded) {
    return (
      <SettingsSkeleton
        sections={[{ fields: 2 }, { rows: 1 }, { rows: 3 }]}
        label="Loading billing…"
      />
    )
  }

  return (
    <div className="max-w-3xl px-4 py-5 sm:px-6 sm:py-6 md:px-9 md:py-7">
      <div className="mb-6">
        <h1 className="text-lg font-semibold text-foreground">Billing & Subscription</h1>
        <p className="text-xs text-muted-foreground">Manage your plan and usage</p>
      </div>

      {sharedBrand && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {sharedBrand.name}&rsquo;s plan is managed by its owner.
        </div>
      )}

      {linkedPlan && !justPaid && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          Your {linkedPlan === "team" ? "Team" : "Solo"} plan is active.
        </div>
      )}

      {justPaid && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {isFreePlan
            ? "Payment received. Your plan updates in a few seconds."
            : `Payment received. You're on ${planLabel}.`}
        </div>
      )}

      {!subscription ? (
        <Card className="mb-4">
          <CardContent className="space-y-3 py-10 text-center">
            <p className="text-sm text-muted-foreground">No active subscription found.</p>
            {sharedBrand ? null : billedByShopify ? (
              <ShopifyPlanAction manageUrl={shopifyManageUrl} label="View plans in Shopify" />
            ) : (
              <Link href="/choose-plan?cycle=monthly">
                <Button className="gap-1 bg-[#15803d] text-white hover:bg-[#166534]">
                  View Plans <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Current Plan */}
          <Card className="mb-4">
            <div className="flex items-center gap-3 border-b px-5 py-3">
              <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md bg-emerald-50">
                <CreditCard className="h-4 w-4 text-emerald-600" strokeWidth={1.5} />
              </div>
              <div>
                <p className="text-sm font-semibold leading-tight text-foreground">{sharedBrand ? "Your account" : "Current Plan"}</p>
                <p className="text-xs leading-tight text-muted-foreground">
                  {isFreePlan
                    ? "Free plan"
                    : `Billed ${subscription.billing_cycle || "monthly"}${billedByShopify ? " through Shopify" : ""}`}
                  {!isFreePlan && !billedByShopify && !subscription.cancel_at_period_end && subscription.current_period_end &&
                    ` · Next renewal ${new Date(subscription.current_period_end).toLocaleDateString()}`}
                </p>
              </div>
            </div>

            <CardContent className="space-y-5 pt-5">
              {/* Plan banner */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-emerald-100 bg-emerald-50/60 px-5 py-4">
                <div className="flex items-center gap-3">
                  <span className={`rounded-md px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${planColor}`}>
                    {planLabel}
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-foreground">
                      {subscription.plan?.display_name || `Plan ${planLabel}`}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{subscription.status}</p>
                  </div>
                </div>
                {subscription.plan?.price != null && (
                  <div className="text-left sm:text-right">
                    <span className="text-xl font-bold text-foreground">${subscription.plan.price}</span>
                    <span className="text-xs text-muted-foreground">
                      /{subscription.billing_cycle === "yearly" ? "year" : "month"}
                    </span>
                  </div>
                )}
              </div>

              {/* Usage */}
              <div>
                <p className="mb-3 text-sm font-medium text-foreground">Usage this period</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {usageRows().map((row) => {
                    const pct = row.max ? Math.min(100, Math.round((row.used / row.max) * 100)) : 100
                    return (
                      <div key={row.label} className="rounded-lg bg-muted/50 px-4 py-3">
                        <p className="text-xs text-muted-foreground">{row.label}</p>
                        <p className="mt-0.5 text-sm font-semibold text-foreground">
                          {row.used}{" "}
                          <span className="font-normal text-muted-foreground">of {row.max ?? "unlimited"}</span>
                        </p>
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div className="h-full rounded-full bg-emerald-600" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              {subscription.cancel_at_period_end && (
                <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                  <AlertCircle className="h-4 w-4 flex-shrink-0" />
                  {subscription.moving_to_shopify
                    ? `Your Shopify store is linked, so your card plan won't renew. It stays active until ${new Date(subscription.current_period_end).toLocaleDateString()}; then choose a plan in Shopify.`
                    : `Plan cancels on ${new Date(subscription.current_period_end).toLocaleDateString()}. Access continues until then.`}
                </div>
              )}

              {billedByShopify && (
                <p className="text-xs text-muted-foreground">
                  Your plan is billed through Shopify. Upgrade, downgrade or cancel it on Shopify&rsquo;s plan page;
                  charges appear on your Shopify bill.
                </p>
              )}

              {billedByPolar && !isFreePlan && (
                <p className="text-xs text-muted-foreground">
                  Change your plan or card, cancel, or download invoices with Manage billing.
                </p>
              )}

              {portalError && <p className="text-xs text-red-600">{portalError}</p>}

              <div className="flex flex-wrap gap-2 border-t pt-3">
                {billedByShopify ? (
                  sharedBrand && isFreePlan ? null : (
                    <ShopifyPlanAction manageUrl={shopifyManageUrl} label={isFreePlan ? "Upgrade plan in Shopify" : "Manage plan in Shopify"} />
                  )
                ) : billedByPolar && !isFreePlan ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={openPortal}
                    disabled={portalLoading}
                    className="gap-1 border-emerald-600 text-emerald-800 hover:bg-emerald-600 hover:text-white"
                  >
                    {portalLoading ? "Opening…" : "Manage billing"} <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                ) : sharedBrand ? null : (
                  <Link href="/choose-plan?cycle=monthly">
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1 border-emerald-600 text-emerald-800 hover:bg-emerald-600 hover:text-white"
                    >
                      Upgrade plan <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                )}
              </div>
            </CardContent>
          </Card>
        </>
      )}

      {memberOnly && (
        <Card className="mb-4">
          <CardContent className="flex flex-col items-start gap-2 py-5">
            <Link href="/dashboard/brand/create">
              <Button
                variant="outline"
                size="sm"
                className="gap-1 border-emerald-600 text-emerald-800 hover:bg-emerald-600 hover:text-white"
              >
                Create your own free workspace <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
            <p className="text-xs text-muted-foreground">Separate from the workspaces you were invited to.</p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function ShopifyPlanAction({ manageUrl, label }: { manageUrl: string | null; label: string }) {
  if (!manageUrl) {
    return (
      <p className="text-xs text-muted-foreground">
        To change your plan, open <strong>Instroom</strong> in your Shopify admin (Apps → Instroom).
      </p>
    )
  }
  return (
    <a href={manageUrl} target="_blank" rel="noopener noreferrer">
      <Button
        variant="outline"
        size="sm"
        className="gap-1 border-emerald-600 text-emerald-800 hover:bg-emerald-600 hover:text-white"
      >
        {label} <ArrowRight className="h-3.5 w-3.5" />
      </Button>
    </a>
  )
}