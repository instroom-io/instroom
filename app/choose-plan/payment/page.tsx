"use client";
import { useSearchParams, useRouter } from "next/navigation";
import { Logo } from "@/components/brand/logo"
import { useState, useEffect, Suspense } from "react";
import { useSession } from "next-auth/react";
import { PLAN_TAGLINES, getPlanFeatures, formatPrice, formatPriceSub, Check } from "@/lib/pricing-plans";
import { gaIds, trackEvent } from "@/lib/analytics";

function PaymentPageInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const planKey = searchParams.get("plan") || "team";
  const cycle = (searchParams.get("cycle") === "monthly") ? "monthly" : "yearly";

  const [plan, setPlan] = useState<any>(null);
  const [planLoaded, setPlanLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: session, status } = useSession();
  const userId = session?.user?.id;

  // Their plan today: undefined until known, null for none (or signed out, or
  // when the check fails, so the page still works).
  const [currentPlan, setCurrentPlan] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (status === "loading") return;
    if (!userId) {
      setCurrentPlan(null);
      return;
    }
    let cancelled = false;
    fetch("/api/subscription/check", { method: "POST", signal: AbortSignal.timeout(6000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data?.subscription?.plan?.name ?? null)
      .catch(() => null)
      .then((name: string | null) => {
        if (!cancelled) setCurrentPlan(name);
      });
    return () => { cancelled = true; };
  }, [status, userId]);

  // Pull the same live plan data /choose-plan shows — no separate copy to fall
  // out of sync with pricing, features, or the "free forever" wording.
  useEffect(() => {
    setPlanLoaded(false);
    fetch(`/api/subscription/plans/${planKey}`)
      .then((r) => r.json())
      .then((data) => setPlan(data.plan ?? null))
      .catch(() => setPlan(null))
      .finally(() => setPlanLoaded(true));
  }, [planKey]);

  const isFree = plan ? Number(plan.price_monthly) === 0 : false;
  const price = plan ? formatPrice(plan, cycle) : null;

  const subscribe = async () => {
    if (!userId) {
      router.push("/login");
      return;
    }
    setError(null);
    try {
      setLoading(true);
      const response = await fetch("/api/polar/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: planKey, cycle, ga: gaIds() }),
      });
      const data = await response.json();
      if (response.ok && data.linked) {
        router.push(`/dashboard/settings/billing?linked=${data.linked}`);
        return;
      }
      if (!response.ok || !data.url) {
        setError(data.error || "Couldn't open checkout. Please try again.");
        return;
      }
      const value = cycle === "yearly" ? Number(plan.price_yearly) * 12 : Number(plan.price_monthly);
      await trackEvent("begin_checkout", {
        currency: "USD",
        value,
        items: [{ item_id: `${planKey}_${cycle}`, item_name: plan.display_name, item_variant: cycle, price: value, quantity: 1 }],
      });
      window.location.href = data.url;
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const startBasic = async () => {
    if (!userId) {
      router.push("/login");
      return;
    }
    setError(null);
    try {
      setLoading(true);
      const response = await fetch("/api/subscription/start-trial", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planName: "basic", cycle: "monthly" }),
      });
      const data = await response.json();
      if (!response.ok && !(response.status === 400 && data.error?.includes("already has"))) {
        setError(data.error || "Failed to get started. Please try again.");
        return;
      }
      router.push("/dashboard");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // Both, so the Basic button never shows and then disappears.
  if (!planLoaded || currentPlan === undefined) {
    return (
      <div className="min-h-screen bg-[#F7F9F8] flex items-center justify-center text-[#1E1E1E]">
        Loading...
      </div>
    );
  }

  if (!plan) {
    return (
      <div className="min-h-screen bg-[#F7F9F8] flex flex-col items-center justify-center gap-4 text-[#1E1E1E]">
        <p>We couldn&apos;t find that plan.</p>
        <button
          onClick={() => router.push("/choose-plan")}
          className="rounded-lg py-2 px-5 text-sm font-semibold bg-[#1FAE5B] text-white"
        >
          Back to pricing
        </button>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen bg-[#F7F9F8] text-[#1E1E1E] overflow-hidden">
      <div className="pointer-events-none fixed top-0 left-0 w-64 sm:w-96 h-64 sm:h-96 rounded-full bg-[#1FAE5B]/8 blur-3xl -translate-x-1/2 -translate-y-1/2" />
      <div className="pointer-events-none fixed bottom-0 right-0 w-56 sm:w-80 h-56 sm:h-80 rounded-full bg-[#0F6B3E]/6 blur-3xl translate-x-1/3 translate-y-1/3" />
      <div className="pointer-events-none hidden sm:block fixed top-1/3 right-1/4 w-64 h-64 rounded-full bg-[#2C8EC4]/5 blur-3xl" />

      <div className="fixed top-4 sm:top-6 left-4 sm:left-12 z-50">
        <Logo size="page" alt="Instroom" priority className="drop-shadow-sm" />
      </div>

      <div className="relative min-h-screen flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-sm sm:max-w-xl md:max-w-4xl bg-white border border-[#0F6B3E]/15 rounded-2xl shadow-2xl flex flex-col md:flex-row overflow-hidden">
          <div className="md:w-1/2 p-6 sm:p-8 flex flex-col justify-center bg-gradient-to-br from-[#1FAE5B]/5 to-[#0F6B3E]/5 border-b md:border-b-0 md:border-r-0">
            <h2 className="text-xl sm:text-2xl font-bold mb-1 text-center md:text-left text-[#1E1E1E]">Your Plan</h2>
            <h3 className="text-lg font-semibold mb-1 text-[#1E1E1E]">
              {plan.display_name}
            </h3>
            <div className="text-3xl font-bold mb-1 text-[#1E1E1E]">
              {price!.amount}
              {price!.period && <span className="text-base font-medium text-[#71717a]">{price!.period}</span>}
            </div>
            <p className="mb-2 text-xs text-[#71717a]">{formatPriceSub(plan, cycle)}</p>
            <p className="mb-6 text-xs text-[#0F6B3E] font-semibold">{PLAN_TAGLINES[planKey] ?? ""}</p>
            <ul className="space-y-3 text-sm text-[#1E1E1E] mb-6">
              {getPlanFeatures(plan).map((feature, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex-shrink-0 w-[18px] h-[18px] rounded-full bg-[#EAF7F0] grid place-items-center">
                    <Check />
                  </span>
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
            <button
              className="w-full text-sm text-[#0F6B3E] hover:underline mt-auto"
              type="button"
              onClick={() => router.back()}
            >
              &larr; Choose a different plan
            </button>
          </div>
          <div className="md:w-1/2 p-6 sm:p-8 flex flex-col justify-center">
            <h2 className="text-xl sm:text-2xl font-bold mb-2 text-center md:text-left text-[#1E1E1E]">
              {isFree ? "Get Started for Free" : `Subscribe to ${plan.display_name}`}
            </h2>
            <p className="text-sm sm:text-base text-[#666666] text-center md:text-left mb-6 sm:mb-8">
              {isFree
                ? "Click below to get started — free forever."
                : "Pay securely by card. Cancel anytime from Settings → Billing."}
            </p>
            {error && (
              <div className="mb-4 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                {error}
              </div>
            )}
            {!isFree && currentPlan === "basic" && (
              <p className="mb-3 text-center text-sm font-medium text-[#0F6B3E]">You&apos;re on Basic now.</p>
            )}
            <button
              onClick={isFree ? startBasic : subscribe}
              disabled={loading}
              className="w-full rounded-lg py-3 px-6 text-center text-base font-semibold transition-all duration-150 bg-gradient-to-r from-[#1FAE5B] to-[#0F6B3E] text-white shadow-lg shadow-[#1FAE5B]/25 hover:shadow-xl hover:shadow-[#1FAE5B]/35 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? "Processing..." : isFree ? "Get Started" : `Subscribe to ${plan.display_name}`}
            </button>
            {!isFree && !currentPlan && (
              <button
                onClick={startBasic}
                disabled={loading}
                className="w-full rounded-lg py-3 px-6 text-center text-base font-semibold transition-all duration-150 bg-white border-2 border-[#0F6B3E] text-[#0F6B3E] hover:bg-[#0F6B3E]/5 disabled:opacity-50 disabled:cursor-not-allowed mt-3"
              >
                Start on Basic for free
              </button>
            )}
            <button
              onClick={() => router.push("/choose-plan")}
              disabled={loading}
              className="w-full rounded-lg py-3 px-6 text-center text-base font-semibold transition-all duration-150 bg-white border-2 border-[#0F6B3E] text-[#0F6B3E] hover:bg-[#0F6B3E]/5 disabled:opacity-50 disabled:cursor-not-allowed mt-3"
            >
              Cancel
            </button>
            {!isFree && (
              <p className="mt-4 text-center text-xs text-[#71717a]">
                Questions? <a href="mailto:billing@instroom.io" className="text-[#0F6B3E] hover:underline">Email billing</a>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PaymentPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F7F9F8] flex items-center justify-center text-[#1E1E1E]">Loading...</div>}>
      <PaymentPageInner />
    </Suspense>
  );
}
