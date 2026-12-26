"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"

type Props = {
  tier: "free" | "pro" | "workspace"
  onSale: boolean
  justPaid: boolean
  endsAt: string | null
  hasBilling: boolean
}

export function ExtensionProCard({ tier, onSale, justPaid, endsAt, hasBilling }: Props) {
  const router = useRouter()
  const [cycle, setCycle] = useState<"yearly" | "monthly">("yearly")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const waiting = justPaid && tier === "free"

  // The payment webhook can land a few seconds after the redirect.
  useEffect(() => {
    if (!waiting) return
    const timers = [3000, 8000, 15000].map((ms) => setTimeout(() => router.refresh(), ms))
    return () => timers.forEach(clearTimeout)
  }, [waiting, router])

  async function open(path: string, body?: unknown) {
    setError(null)
    setLoading(true)
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.url) throw new Error(data.error || "Something went wrong. Please try again.")
      window.location.href = data.url
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.")
      setLoading(false)
    }
  }

  const manage = (
    <Button variant="outline" className="w-full" disabled={loading} onClick={() => open("/api/polar/portal")}>
      {loading ? "Opening…" : "Manage billing"}
    </Button>
  )

  return (
    <main className="min-h-screen flex items-center justify-center bg-muted/30 px-4">
      <div className="w-full max-w-md rounded-xl border bg-background p-8 shadow-sm">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/instroom-wordmark.png" alt="Instroom" className="mx-auto h-8 mb-6" />

        {tier === "pro" ? (
          <>
            <h1 className="text-xl font-semibold mb-2 text-center">You have Extension Pro</h1>
            <p className="text-sm text-muted-foreground mb-6 text-center">
              {endsAt
                ? `It stays active until ${new Date(endsAt).toLocaleDateString()}, then your account goes back to Free.`
                : "Go back to Instagram or TikTok and keep checking creators."}
            </p>
            {manage}
          </>
        ) : tier === "workspace" ? (
          <>
            <h1 className="text-xl font-semibold mb-2 text-center">The extension is included in your plan</h1>
            <p className="text-sm text-muted-foreground mb-6 text-center">
              Your Instroom workspace already covers it, with no 1,000-profile cap.
            </p>
            {hasBilling ? manage : (
              <Button asChild className="w-full"><Link href="/dashboard">Go to dashboard</Link></Button>
            )}
          </>
        ) : waiting ? (
          <>
            <h1 className="text-xl font-semibold mb-2 text-center">Payment received</h1>
            <p className="text-sm text-muted-foreground text-center">
              Turning on Extension Pro. This takes a few seconds.
            </p>
          </>
        ) : !onSale ? (
          <>
            <h1 className="text-xl font-semibold mb-2 text-center">Extension Pro is coming soon</h1>
            <p className="text-sm text-muted-foreground text-center">
              Until then, your free account includes 1,000 creator profiles.
            </p>
          </>
        ) : (
          <>
            <h1 className="text-xl font-semibold mb-1 text-center">Extension Pro</h1>
            <p className="text-sm text-muted-foreground mb-5 text-center">For people who vet creators every week</p>

            <div className="grid grid-cols-2 gap-2 mb-5" role="radiogroup" aria-label="Billing cycle">
              {([
                ["yearly", "Yearly", "$7/month", "$84 billed yearly"],
                ["monthly", "Monthly", "$9/month", "Billed monthly"],
              ] as const).map(([value, label, price, sub]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={cycle === value}
                  onClick={() => setCycle(value)}
                  className={`rounded-lg border p-3 text-left ${cycle === value ? "border-[#1FAE5B] ring-1 ring-[#1FAE5B]" : ""}`}
                >
                  <span className="block text-xs text-muted-foreground">{label}</span>
                  <span className="block text-lg font-semibold">{price}</span>
                  <span className="block text-xs text-muted-foreground">{sub}</span>
                </button>
              ))}
            </div>

            <ul className="text-sm space-y-1.5 mb-6 list-disc pl-5">
              <li>Everything in Free</li>
              <li>No 1,000-profile cap (fair use)</li>
              <li>Email support</li>
            </ul>

            <Button
              className="w-full bg-[#1FAE5B] text-white hover:bg-[#0F6B3E]"
              disabled={loading}
              onClick={() => open("/api/polar/extension-checkout", { cycle })}
            >
              {loading ? "Opening checkout…" : "Get Extension Pro"}
            </Button>
            <p className="mt-3 text-xs text-muted-foreground text-center">Cancel anytime · 7-day money-back</p>
          </>
        )}

        {error && (
          <p role="alert" className="mt-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-md p-3">{error}</p>
        )}
      </div>
    </main>
  )
}
