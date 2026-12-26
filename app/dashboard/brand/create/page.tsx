"use client"

import { useState, useEffect, useRef } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { AlertCircle } from "lucide-react"
import { fetchCached, getCachedData, invalidateCache } from "@/lib/data-cache"
import { sharedWorkspace, type SetupBrand } from "@/lib/paid-setup"
import { pendingShopifyLink } from "@/lib/shopify-link-return"

// ─── Types ────────────────────────────────────────────────────────────────────

interface PlanInfo {
  name: string
  display_name?: string
}

type BizType = "dtc" | "saas" | "service" | "digital"

interface PipeStage {
  color: string
  name: string
  desc: string
  isExit?: boolean
  dotShape?: "circle" | "square"
}

interface PipeGroup {
  label: string
  stages: PipeStage[]
  exitStage?: PipeStage
}

// ─── Static data ──────────────────────────────────────────────────────────────

const BIZ_OPTIONS: {
  id: BizType
  icon: string
  name: string
  desc: string
  badge: string
  badgeMain?: boolean
  locked?: boolean
}[] = [
  {
    id: "dtc",
    icon: "📦",
    name: "DTC / E-commerce",
    desc: "Physical products with shipping & gifting",
    badge: "Main market",
    badgeMain: true,
  },
  {
    id: "saas",
    icon: "💻",
    name: "SaaS / App",
    desc: "Software access, trials, digital onboarding",
    badge: "Coming soon",
    locked: true,
  },
  {
    id: "service",
    icon: "🤝",
    name: "Service business",
    desc: "Agency, coaching, or professional services",
    badge: "Coming soon",
    locked: true,
  },
  {
    id: "digital",
    icon: "🎓",
    name: "Digital product",
    desc: "Courses, templates, downloadable content",
    badge: "Coming soon",
    locked: true,
  },
]

const DTC_PIPELINE: PipeGroup[] = [
  {
    label: "Outreach",
    stages: [
      { color: "#B4B2A9", name: "For outreach", desc: "On list, not yet messaged" },
      { color: "#2C8EC4", name: "Contacted", desc: "DM or email sent, awaiting reply" },
      { color: "#F4B740", name: "In conversation", desc: "Replied — negotiating terms" },
    ],
    exitStage: {
      color: "#E24B4A",
      name: "Not interested",
      desc: "Declined or went silent",
      isExit: true,
      dotShape: "square",
    },
  },
  {
    label: "Closed collaboration",
    stages: [
      { color: "#1FAE5B", name: "Deal agreed", desc: "Terms confirmed — gifting, paid, or affiliate" },
      { color: "#2C8EC4", name: "Order placed", desc: "Product ordered or shipment initiated" },
      { color: "#F4B740", name: "In transit", desc: "Shipped — tracking shared with creator" },
      { color: "#1FAE5B", name: "Delivered", desc: "Creator confirmed receipt of product" },
      { color: "#E24B4A", name: "Delivery problem", desc: "Lost, returned, or wrong item" },
      { color: "#1FAE5B", name: "Posted", desc: "Content is live — tracking begins" },
    ],
    exitStage: {
      color: "#888780",
      name: "No post",
      desc: "Product received, no content posted yet",
      isExit: true,
      dotShape: "square",
    },
  },
]

const SUCCESS_STAGE_CHIPS: { label: string; bg: string; color: string; border: string }[] = [
  { label: "For outreach", bg: "#f5f5f5", color: "#666", border: "#eee" },
  { label: "Contacted", bg: "#E6F1FB", color: "#0C447C", border: "#B5D4F4" },
  { label: "In conversation", bg: "#FFF8EC", color: "#7a4c00", border: "#FAC775" },
  { label: "Not interested ✕", bg: "#FEF0F0", color: "#a32d2d", border: "#F7C1C1" },
  { label: "Deal agreed", bg: "#e0f7ec", color: "#0e7a42", border: "#9FE1CB" },
  { label: "Order placed", bg: "#E6F1FB", color: "#0C447C", border: "#B5D4F4" },
  { label: "In transit", bg: "#FFF8EC", color: "#7a4c00", border: "#FAC775" },
  { label: "Delivered", bg: "#e0f7ec", color: "#0e7a42", border: "#9FE1CB" },
  { label: "Delivery problem", bg: "#FEF0F0", color: "#a32d2d", border: "#F7C1C1" },
  { label: "Posted", bg: "#e0f7ec", color: "#0e7a42", border: "#9FE1CB" },
  { label: "No post ✕", bg: "#f5f5f5", color: "#555", border: "#eee" },
]

// ─── Sub-components ───────────────────────────────────────────────────────────

function StepDot({ active }: { active: boolean }) {
  return (
    <div
      className="transition-all duration-200"
      style={{
        width: active ? 18 : 6,
        height: 6,
        borderRadius: active ? 3 : "50%",
        background: active ? "#1FAE5B" : "#e0e0e0",
      }}
    />
  )
}

function PipelineRow({ stage }: { stage: PipeStage }) {
  const isExit = stage.isExit
  return (
    <div
      className={`flex items-center gap-2.5 px-3 py-1.5 rounded-lg border ${
        isExit ? "border-red-100 bg-red-50/40 opacity-80" : "border-gray-100 bg-gray-50"
      }`}
    >
      <div
        className="shrink-0"
        style={{
          width: 8,
          height: 8,
          borderRadius: stage.dotShape === "square" ? 2 : "50%",
          background: stage.color,
        }}
      />
      <span className={`text-xs font-semibold flex-1 ${isExit ? "text-gray-400" : "text-gray-900"}`}>
        {stage.name}
      </span>
      <span className="text-[11px] text-gray-400">{stage.desc}</span>
      {isExit && (
        <span
          className="text-[9px] font-semibold px-1.5 py-px rounded uppercase tracking-wide shrink-0"
          style={{
            border: `1px solid ${stage.color === "#E24B4A" ? "#f7c1c1" : "#e0e0e0"}`,
            background: stage.color === "#E24B4A" ? "#fef0f0" : "#f5f5f5",
            color: stage.color === "#E24B4A" ? "#E24B4A" : "#888",
          }}
        >
          exit
        </span>
      )}
    </div>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function CreateBrandPage() {
  const router = useRouter()
  const { data: session } = useSession()

  const [step, setStep] = useState(1)
  const TOTAL = 3

  const isMounted = useRef(false)
  useEffect(() => {
    const t = setTimeout(() => { isMounted.current = true }, 100)
    return () => clearTimeout(t)
  }, [])

  // Sent here by Billing right after paying (INS-130). The heading only shows
  // when the plan really is paid and they own no workspace.
  const justPaid = useSearchParams().get("paid") === "1"
  const userId = session?.user?.id
  const subscriptionKey = `/api/subscription/check?user=${userId}`
  const [paidPlan, setPaidPlan] = useState<PlanInfo | null>(
    () => getCachedData<{ subscription?: { plan?: PlanInfo } }>(subscriptionKey)?.subscription?.plan ?? null
  )
  const [brands, setBrands] = useState<SetupBrand[] | null>(
    () => getCachedData<{ brands?: SetupBrand[] }>("/api/brand/list")?.brands ?? null
  )
  useEffect(() => {
    if (!justPaid || !userId) return
    const load = async (url: string, init?: RequestInit) => {
      const r = await fetch(url, init)
      if (!r.ok) throw new Error(`Request failed (${r.status})`)
      return r.json()
    }
    fetchCached<{ subscription?: { plan?: PlanInfo } }>(subscriptionKey, () =>
      load("/api/subscription/check", { method: "POST" })
    )
      .then((d) => setPaidPlan(d?.subscription?.plan ?? null))
      .catch(() => {})
    fetchCached<{ brands?: SetupBrand[] }>("/api/brand/list", () => load("/api/brand/list"))
      .then((d) => setBrands(d?.brands ?? null))
      .catch(() => {})
  }, [justPaid, userId, subscriptionKey])
  const showPaidIntro =
    justPaid && !!paidPlan && paidPlan.name.toLowerCase() !== "basic" && !!brands && !brands.some((b) => b.isOwner)
  const shared = showPaidIntro && brands ? sharedWorkspace(brands) : null
  const [createdId, setCreatedId] = useState<string | null>(null)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [nameError, setNameError] = useState(false)

  const [formData, setFormData] = useState({
    name: "",
    description: "",
    website_url: "",
  })
  const [selectedBiz] = useState<BizType>("dtc") // only dtc selectable for now

  // ── Handlers ────────────────────────────────────────────────────────────────

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target
    setFormData((prev) => ({ ...prev, [name]: value }))
    if (name === "name" && value.trim()) setNameError(false)
  }

  const goNext = () => {
    if (step === 1) {
      if (!formData.name.trim()) {
        setNameError(true)
        return
      }
      setNameError(false)
    }
    if (step === 2) {
      handleConfirm()
      return
    }
    if (step < TOTAL) setStep((s) => s + 1)
  }

  const goBack = () => {
    if (step > 1 && step < TOTAL) setStep((s) => s - 1)
  }

  const handleConfirm = async () => {
    setError("")
    setLoading(true)
    try {
      const response = await fetch("/api/brand/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error || "Failed to create workspace")
        setLoading(false)
        return
      }
      // The workspace switcher reads this list from the shared cache.
      invalidateCache("/api/brand/list")
      invalidateCache("/api/brands/me")
      setCreatedId(data.brand?.id ?? null)
      setStep(3)
    } catch {
      setError("An error occurred. Please try again.")
    } finally {
      setLoading(false)
    }
  }

  // ── Not signed in guard ──────────────────────────────────────────────────────

  if (!session) {
    return (
      <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl w-full max-w-[480px] overflow-hidden shadow-2xl">
          <div className="h-1 bg-gray-100">
            <div className="h-full bg-[#1FAE5B] rounded-r-sm" style={{ width: "25%" }} />
          </div>
          <div className="px-7 pt-7 pb-6">
            <div className="text-[11px] font-semibold text-[#1FAE5B] uppercase tracking-widest mb-1.5">
              Sign in required
            </div>
            <div className="text-xl font-bold text-gray-900 mb-1 leading-snug">Access restricted</div>
            <p className="text-[13px] text-gray-400 leading-relaxed">
              You need to be signed in to create a workspace.
            </p>
          </div>
        </div>
      </div>
    )
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  const progressWidth = `${(step / TOTAL) * 100}%`

  const goToShared = () => {
    if (shared) router.push(`/dashboard/manage-influencers?brandId=${encodeURIComponent(shared.id)}`)
  }

  const close = () => {
    if (step >= 3 || loading) return
    // After paying, "back" would be the checkout page.
    if (shared) goToShared()
    else if (justPaid) router.push("/dashboard/settings/billing")
    else router.back()
  }

  const handleBackdropClose = () => {
    if (!isMounted.current) return
    close()
  }

  const handleXClose = close

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4"
      onClick={handleBackdropClose}
    >
      <div
        className="relative bg-white rounded-2xl w-[640px] max-w-[calc(100vw-2rem)] max-h-[90vh] shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* X button */}
        {step < 3 && (
          <button
            onClick={handleXClose}
            className="absolute top-5 right-4 sm:right-6 z-10 text-gray-400 hover:text-gray-600 transition-colors p-1"
            aria-label="Close"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M2 2l12 12M14 2L2 14" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
            </svg>
          </button>
        )}

        {/* Progress bar — fixed, never scrolls with the body */}
        <div className="h-1 bg-gray-100 flex-shrink-0">
          <div
            className="h-full bg-[#1FAE5B] rounded-r-sm transition-[width] duration-300 ease-in-out"
            style={{ width: progressWidth }}
          />
        </div>

        {/* Body — the only region that scrolls, so the header/progress bar
            above and the footer below stay fully visible on any viewport
            height. min-h-0 is required for a flex child to actually shrink
            and scroll instead of overflowing its flex-1 sibling. */}
        <div className="px-4 sm:px-6 pt-5 sm:pt-6 pb-5 flex-1 min-h-0 overflow-y-auto">

          {/* ── Step 1: Workspace info ── */}
          {step === 1 && (
            <div>
              <div className="text-[11px] font-semibold text-[#1FAE5B] uppercase tracking-widest mb-1.5">
                Step 1 of 3
              </div>
              <div className="text-xl font-bold text-gray-900 mb-1 pr-8 leading-snug">
                {showPaidIntro
                  ? `Your ${paidPlan?.display_name || paidPlan?.name} plan is active. Create your workspace.`
                  : "Set up your workspace"}
              </div>
              <p className={`text-[13px] mb-5 leading-relaxed ${shared ? "text-gray-600" : "text-gray-400"}`}>
                {shared
                  ? "This one is yours, separate from the workspaces you were invited to."
                  : "Tell us about this workspace so we can set it up correctly."}
              </p>

              {error && (
                <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-600 mb-3.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="mb-4">
                <div className="text-xs font-semibold text-gray-700 mb-1.5 flex items-center gap-1">
                  Workspace name <span className="text-[#1FAE5B]">*</span>
                </div>
                <Input
                  name="name"
                  data-tour="wizard-brand-name"
                  value={formData.name}
                  onChange={handleChange}
                  placeholder="e.g., My Fashion Brand"
                  autoComplete="off"
                  className={`w-full text-[13px] text-gray-900 bg-white rounded-lg border px-3 py-2.5 outline-none ${
                    nameError ? "border-[#E24B4A]" : "border-gray-200"
                  }`}
                  disabled={loading}
                />
                {nameError && (
                  <p className="text-[11px] text-[#E24B4A] mt-1">Workspace name is required.</p>
                )}
              </div>

              <div className="mb-4">
                <div className="text-xs font-semibold text-gray-700 mb-1.5">Description</div>
                <Input
                  name="description"
                  data-tour="wizard-brand-description"
                  value={formData.description}
                  onChange={handleChange}
                  placeholder="What does your brand do?"
                  autoComplete="off"
                  className="w-full text-[13px] text-gray-900 bg-white rounded-lg border border-gray-200 px-3 py-2.5 outline-none"
                  disabled={loading}
                />
              </div>

              <div className="mb-4">
                <div className="text-xs font-semibold text-gray-700 mb-1.5">Website URL</div>
                <Input
                  name="website_url"
                  data-tour="wizard-brand-website"
                  value={formData.website_url}
                  onChange={handleChange}
                  placeholder="https://example.com"
                  type="url"
                  autoComplete="off"
                  className="w-full text-[13px] text-gray-900 bg-white rounded-lg border border-gray-200 px-3 py-2.5 outline-none"
                  disabled={loading}
                />
              </div>
            </div>
          )}


          {/* ── Step 2: Pipeline review ── */}
          {step === 2 && (
            <div>
              <div className="text-[11px] font-semibold text-[#1FAE5B] uppercase tracking-widest mb-1.5">
                Step 2 of 3
              </div>
              <div className="text-xl font-bold text-gray-900 mb-1 leading-snug">Your DTC pipeline stages</div>
              <p className="text-[13px] text-gray-400 mb-3 leading-relaxed">
                These will appear across your pipeline, campaign tracker, and analytics.
              </p>

              <div className="pr-0.5">
                {DTC_PIPELINE.map((group) => (
                  <div key={group.label} className="mb-2.5">
                    <div className="text-[10px] font-bold text-gray-300 uppercase tracking-widest mb-1 pl-0.5">
                      {group.label}
                    </div>
                    <div className="flex flex-col gap-1">
                      {group.stages.map((stage) => (
                        <PipelineRow key={stage.name} stage={stage} />
                      ))}
                    </div>
                    {group.exitStage && (
                      <>
                        <div className="flex items-center gap-2 text-[10px] font-semibold text-gray-300 uppercase tracking-wide my-1.5">
                          <span className="flex-1 h-px bg-gray-100 block" />
                          exit
                          <span className="flex-1 h-px bg-gray-100 block" />
                        </div>
                        <div className="flex flex-col gap-1">
                          <PipelineRow stage={group.exitStage} />
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>

              {error && (
                <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-600 mt-3">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </div>
          )}

          {/* ── Step 3: Success ── */}
          {step === 3 && (
            <div className="py-1 pb-2 text-center">
              <div className="w-[52px] h-[52px] rounded-full bg-[#e0f7ec] flex items-center justify-center mx-auto mb-4">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M5 12l5 5L19 7"
                    stroke="#1FAE5B"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>

              <div className="text-xl font-bold text-gray-900 mb-1 leading-snug">
                {formData.name ? `${formData.name} is ready!` : "Workspace ready!"}
              </div>
              <p className="text-[13px] text-gray-400 leading-relaxed">
                Your workspace is configured with 11 DTC pipeline stages. Every status now matches exactly how your
                fulfillment works.
              </p>

              <div className="flex flex-wrap gap-1.5 mt-3.5 justify-center">
                <span className="text-[11px] font-medium px-2.5 py-1 rounded-full border border-[#9FE1CB] bg-[#f0fbf5] text-[#0e7a42]">
                  📦 DTC / E-commerce
                </span>
                <span className="text-[11px] font-medium px-2.5 py-1 rounded-full border border-gray-200 bg-gray-50 text-gray-500">
                  11 stages configured
                </span>
              </div>

              <div className="mt-4 bg-gray-50 border border-gray-100 rounded-xl px-4 py-3.5 text-left">
                <div className="text-[10px] font-bold text-gray-300 uppercase tracking-widest mb-2.5">
                  Pipeline at a glance
                </div>
                <div
                  className="grid gap-1.5"
                  style={{ gridTemplateColumns: "repeat(auto-fill, minmax(100px, 1fr))" }}
                >
                  {SUCCESS_STAGE_CHIPS.map((c) => (
                    <span
                      key={c.label}
                      className="text-[10px] font-medium px-2.5 py-0.5 rounded-full border text-center truncate"
                      style={{ background: c.bg, color: c.color, borderColor: c.border }}
                    >
                      {c.label}
                    </span>
                  ))}
                </div>
              </div>

              <Button
                onClick={() => router.push(
                  pendingShopifyLink() ?? `/dashboard/manage-influencers${createdId ? `?brandId=${createdId}` : ""}`
                )}
                className="mt-5 text-[13px] font-semibold text-white bg-[#1FAE5B] hover:bg-[#18a050] border-none rounded-lg px-7 py-2.5 cursor-pointer"
              >
                {pendingShopifyLink() ? "Connect your Shopify store →" : "Go to my workspace →"}
              </Button>
            </div>
          )}
        </div>

        {/* Footer (hidden on step 3) */}
        {step < 3 && (
          <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-t border-gray-100 bg-gray-50/50 rounded-b-2xl gap-2.5 flex-shrink-0">
            <div className="flex gap-1.5 items-center">
              {Array.from({ length: TOTAL }).map((_, i) => (
                <StepDot key={i} active={i === step - 1} />
              ))}
            </div>

            {step > 1 && (
              <button
                onClick={goBack}
                disabled={loading}
                className="text-[13px] text-gray-400 bg-transparent border border-gray-200 rounded-lg px-4 py-2.5 cursor-pointer flex items-center gap-1.5 font-[inherit] hover:bg-gray-50 disabled:opacity-50"
              >
                ← Back
              </button>
            )}

            <button
              onClick={goNext}
              disabled={loading}
              className="text-[13px] font-semibold text-white bg-[#1FAE5B] border-none rounded-lg px-5 py-2.5 cursor-pointer font-[inherit] flex-1 hover:bg-[#18a050] transition-colors disabled:opacity-70"
            >
              {loading ? "Creating..." : step === 2 ? "Confirm & create workspace" : "Next →"}
            </button>
          </div>
        )}

        {step < 3 && shared && (
          <div className="flex-shrink-0 bg-gray-50/50 px-4 pb-4 text-center sm:px-6">
            <button
              onClick={goToShared}
              disabled={loading}
              className="max-w-full truncate text-[13px] text-gray-600 underline underline-offset-4 hover:text-gray-900 disabled:opacity-50"
            >
              Not now, go to {shared.name}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}