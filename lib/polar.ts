import "server-only"
import crypto from "crypto"
import { prisma } from "@/lib/prisma"
import { syncBrandActivityWithSubscription } from "@/lib/subscription-limits"

// Card billing for Solo and Team. POLAR_SERVER=sandbox uses sandbox.polar.sh.
const API_BASE = process.env.POLAR_SERVER === "sandbox" ? "https://sandbox-api.polar.sh" : "https://api.polar.sh"

// Grace so a renewal isn't cut off before its webhook lands.
export const POLAR_GRACE_MS = 24 * 60 * 60 * 1000

export type PaidPlan = "solo" | "team"
export type Cycle = "monthly" | "yearly"

const PRODUCT_ENV: Record<`${PaidPlan}:${Cycle}`, string> = {
  "solo:monthly": "POLAR_PRODUCT_SOLO_MONTHLY",
  "solo:yearly": "POLAR_PRODUCT_SOLO_YEARLY",
  "team:monthly": "POLAR_PRODUCT_TEAM_MONTHLY",
  "team:yearly": "POLAR_PRODUCT_TEAM_YEARLY",
}

export function polarProductId(plan: string, cycle: Cycle): string | null {
  const key = PRODUCT_ENV[`${plan}:${cycle}` as keyof typeof PRODUCT_ENV]
  return key ? process.env[key]?.trim() || null : null
}

export function planForProduct(productId: string | null | undefined): { plan: PaidPlan; cycle: Cycle } | null {
  if (!productId) return null
  for (const [key, env] of Object.entries(PRODUCT_ENV)) {
    if (process.env[env]?.trim() === productId) {
      const [plan, cycle] = key.split(":") as [PaidPlan, Cycle]
      return { plan, cycle }
    }
  }
  return null
}

async function polarPost<T>(path: string, body: unknown): Promise<T> {
  const token = process.env.POLAR_ACCESS_TOKEN
  if (!token) throw new Error("POLAR_ACCESS_TOKEN is not set")
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`Polar ${path} failed (${res.status}): ${JSON.stringify(data)?.slice(0, 400)}`)
  return data as T
}

export async function createPolarCheckout(opts: {
  productId: string
  userId: string
  email: string | null
  name: string | null
  plan: PaidPlan
  cycle: Cycle
  ga: { clientId: string | null; sessionId: string | null }
  successUrl: string
  returnUrl: string
}) {
  const ga = {
    ...(opts.ga.clientId ? { ga_client_id: opts.ga.clientId } : {}),
    ...(opts.ga.sessionId ? { ga_session_id: opts.ga.sessionId } : {}),
  }
  const data = await polarPost<{ url: string }>("/v1/checkouts/", {
    products: [opts.productId],
    external_customer_id: opts.userId,
    ...(opts.email ? { customer_email: opts.email } : {}),
    ...(opts.name ? { customer_name: opts.name } : {}),
    metadata: { user_id: opts.userId, plan: opts.plan, cycle: opts.cycle, ...ga },
    success_url: opts.successUrl,
    return_url: opts.returnUrl,
  })
  return data.url
}

export async function createPolarPortalUrl(userId: string, returnUrl: string) {
  const data = await polarPost<{ customer_portal_url: string }>("/v1/customer-sessions/", {
    external_customer_id: userId,
    return_url: returnUrl,
  })
  return data.customer_portal_url
}

/** Standard Webhooks check; accepts both Polar secret schemes. */
export function verifyPolarWebhook(rawBody: string, headers: Headers): boolean {
  const secret = process.env.POLAR_WEBHOOK_SECRET
  const id = headers.get("webhook-id")
  const timestamp = headers.get("webhook-timestamp")
  const signatures = headers.get("webhook-signature")
  if (!secret || !id || !timestamp || !signatures) return false
  if (!Number.isFinite(Number(timestamp)) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false

  const keys = [Buffer.from(secret, "utf8")]
  if (secret.startsWith("whsec_")) keys.push(Buffer.from(secret.slice(6), "base64"))

  const content = `${id}.${timestamp}.${rawBody}`
  const given = signatures
    .split(" ")
    .map((s) => s.split(",")[1])
    .filter(Boolean)
    .map((s) => Buffer.from(s, "base64"))

  return keys.some((key) => {
    const expected = crypto.createHmac("sha256", key).update(content).digest()
    return given.some((sig) => sig.length === expected.length && crypto.timingSafeEqual(sig, expected))
  })
}

type PolarSubscription = {
  id: string
  status: string
  product_id: string
  customer_id: string
  recurring_interval?: string | null
  current_period_start?: string | null
  current_period_end?: string | null
  cancel_at_period_end?: boolean
  metadata?: Record<string, unknown> | null
  customer?: { external_id?: string | null } | null
}

const PAID_STATUSES = ["active", "trialing", "past_due"]

async function planId(name: string) {
  const plan = await prisma.subscriptionPlan.findUnique({ where: { name }, select: { id: true } })
  if (!plan) throw new Error(`Plan "${name}" not found`)
  return plan.id
}

/** Writes a Polar subscription event to the account. Returns what it did. */
export async function applyPolarSubscription(sub: PolarSubscription, eventAt: Date): Promise<string> {
  const metaUser = typeof sub.metadata?.user_id === "string" ? sub.metadata.user_id : null
  const userId = metaUser || sub.customer?.external_id || null
  if (!userId) return "no user"
  if (!(await prisma.user.findUnique({ where: { id: userId }, select: { id: true } }))) return "unknown user"

  const existing = await prisma.userSubscription.findUnique({ where: { user_id: userId } })
  if (existing?.last_webhook_event_at && existing.last_webhook_event_at > eventAt) return "stale"
  if (existing?.billing_provider === "shopify") return "shopify-billed"

  const mapped = planForProduct(sub.product_id)
  const paid = PAID_STATUSES.includes(sub.status) && !!mapped
  const otherSubscription = existing?.payment_subscription_id && existing.payment_subscription_id !== sub.id
  // An old subscription ending must not undo a newer one.
  if (!paid && otherSubscription && existing?.billing_provider === "polar") return "other subscription"

  const common = {
    billing_provider: "polar",
    payment_customer_id: sub.customer_id,
    payment_subscription_id: sub.id,
    last_webhook_event_at: eventAt,
  }

  if (paid && mapped) {
    const end = sub.current_period_end ? new Date(new Date(sub.current_period_end).getTime() + POLAR_GRACE_MS) : null
    const data = {
      ...common,
      plan_id: await planId(mapped.plan),
      status: sub.status === "trialing" ? "trialing" : "active",
      billing_cycle: sub.recurring_interval === "year" ? "yearly" : mapped.cycle,
      current_period_start: sub.current_period_start ? new Date(sub.current_period_start) : new Date(),
      current_period_end: end,
      // Set while a cancel is scheduled; access runs to the period end.
      ended_at: sub.cancel_at_period_end ? end : null,
    }
    await prisma.userSubscription.upsert({
      where: { user_id: userId },
      update: data,
      create: { user_id: userId, ...data },
    })
  } else {
    const data = {
      ...common,
      plan_id: await planId("basic"),
      status: "active",
      current_period_end: null,
      ended_at: null,
    }
    await prisma.userSubscription.upsert({
      where: { user_id: userId },
      update: data,
      create: { user_id: userId, billing_cycle: "monthly", ...data },
    })
  }

  await syncBrandActivityWithSubscription(userId)
  return paid ? `${mapped!.plan} ${sub.status}` : "basic"
}

export async function hasActivePolarPlan(userId: string) {
  const sub = await prisma.userSubscription.findUnique({
    where: { user_id: userId },
    select: { billing_provider: true, status: true, plan: { select: { name: true } } },
  })
  return sub?.billing_provider === "polar" && ["active", "trialing"].includes(sub.status) && sub.plan.name !== "basic"
}
