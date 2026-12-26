import "server-only"
import crypto from "crypto"
import { prisma } from "@/lib/prisma"
import { syncBrandActivityWithSubscription } from "@/lib/subscription-limits"
import { sendBillingAlertEmail } from "@/lib/email"
import { queueGhlPaid } from "@/lib/ghl-sync"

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

// Extension Pro lives in ExtensionSubscription, never in UserSubscription.
const EXTENSION_PRODUCT_ENV: Record<Cycle, string> = {
  monthly: "POLAR_PRODUCT_EXTENSION_MONTHLY",
  yearly: "POLAR_PRODUCT_EXTENSION_YEARLY",
}

export function polarExtensionProductId(cycle: Cycle): string | null {
  return process.env[EXTENSION_PRODUCT_ENV[cycle]]?.trim() || null
}

/** Extension Pro stays hidden until both of its Polar products are set. */
export function isExtensionProOnSale(): boolean {
  return !!polarExtensionProductId("monthly") && !!polarExtensionProductId("yearly")
}

function extensionCycleForProduct(productId: string | null | undefined): Cycle | null {
  if (!productId) return null
  if (productId === polarExtensionProductId("monthly")) return "monthly"
  if (productId === polarExtensionProductId("yearly")) return "yearly"
  return null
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

async function polarRequest<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
  const token = process.env.POLAR_ACCESS_TOKEN
  if (!token) throw new Error("POLAR_ACCESS_TOKEN is not set")
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`Polar ${method} ${path} failed (${res.status}): ${JSON.stringify(data)?.slice(0, 400)}`)
  return data as T
}

const polarPost = <T>(path: string, body: unknown) => polarRequest<T>("POST", path, body)

/** Stops renewal; access runs to the period end. Needs subscriptions:write. */
export async function cancelPolarRenewal(subscriptionId: string) {
  await polarRequest("PATCH", `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, { cancel_at_period_end: true })
}

export async function createPolarCheckout(opts: {
  productId: string
  userId: string
  email: string | null
  name: string | null
  plan: PaidPlan | "extension"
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

export async function createPolarPortalUrl(userId: string, returnUrl: string, customerId?: string | null) {
  const data = await polarPost<{ customer_portal_url: string }>("/v1/customer-sessions/", {
    ...(customerId ? { customer_id: customerId } : { external_customer_id: userId }),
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
  created_at?: string | null
  modified_at?: string | null
  customer?: { email?: string | null; external_id?: string | null } | null
}

type PolarCustomer = { id: string; email?: string | null; external_id?: string | null }

const PAID_STATUSES = ["active", "trialing", "past_due"]

async function planId(name: string) {
  const plan = await prisma.subscriptionPlan.findUnique({ where: { name }, select: { id: true } })
  if (!plan) throw new Error(`Plan "${name}" not found`)
  return plan.id
}

/** Sets the External ID so the portal and later events find the account. */
async function linkPolarCustomer(customerId: string, userId: string) {
  try {
    await polarRequest("PATCH", `/v1/customers/${customerId}`, { external_id: userId })
  } catch (error) {
    console.error("[polar] couldn't set external_id", customerId, error)
  }
}

async function alertUnmatched(sub: PolarSubscription, email: string | null, reason: string) {
  const extensionCycle = extensionCycleForProduct(sub.product_id)
  const mapped = extensionCycle ? { plan: "extension pro", cycle: extensionCycle } : planForProduct(sub.product_id)
  await sendBillingAlertEmail("Polar payment not linked to an Instroom account", [
    `Reason: ${reason}`,
    `Polar customer: ${sub.customer_id}${email ? ` (${email})` : ""}`,
    `Subscription: ${sub.id} · ${sub.status}`,
    `Plan: ${mapped ? `${mapped.plan} ${mapped.cycle}` : `unknown product ${sub.product_id}`}`,
    "Fix: set the customer's External ID in Polar to the Instroom user id, or ask the buyer which email they signed up with.",
  ])
}

/** User id first, then the customer's email. */
async function resolveUser(sub: PolarSubscription): Promise<{ userId: string | null; email: string | null; byEmail: boolean }> {
  const metaUser = typeof sub.metadata?.user_id === "string" ? sub.metadata.user_id : null
  const idUser = metaUser || sub.customer?.external_id || null
  if (idUser && (await prisma.user.findUnique({ where: { id: idUser }, select: { id: true } }))) {
    return { userId: idUser, email: sub.customer?.email ?? null, byEmail: false }
  }
  let email = sub.customer?.email ?? null
  if (!email) {
    email = await polarRequest<PolarCustomer>("GET", `/v1/customers/${sub.customer_id}`)
      .then((c) => c.email ?? null)
      .catch(() => null)
  }
  // Case-insensitive via MySQL collation.
  const user = email ? await prisma.user.findFirst({ where: { email: email.trim() }, select: { id: true } }) : null
  return { userId: user?.id ?? null, email, byEmail: !!user }
}

/** Is this event about Extension Pro? By product, or by a subscription we already track. */
async function isExtensionSubscription(sub: PolarSubscription) {
  if (extensionCycleForProduct(sub.product_id)) return true
  if (planForProduct(sub.product_id)) return false
  return !!(await prisma.extensionSubscription.findUnique({
    where: { payment_subscription_id: sub.id },
    select: { id: true },
  }))
}

async function applyExtensionSubscription(sub: PolarSubscription, eventAt: Date): Promise<string> {
  const paid = PAID_STATUSES.includes(sub.status)
  const { userId, email, byEmail } = await resolveUser(sub)
  if (!userId) {
    if (paid) await alertUnmatched(sub, email, "no Instroom account with this user id or email")
    return "no user"
  }
  if (byEmail && !sub.customer?.external_id) await linkPolarCustomer(sub.customer_id, userId)

  const existing = await prisma.extensionSubscription.findUnique({ where: { user_id: userId } })
  if (existing?.last_webhook_event_at && existing.last_webhook_event_at > eventAt) return "stale"
  // An old subscription ending must not undo a newer one.
  if (!paid && existing?.payment_subscription_id && existing.payment_subscription_id !== sub.id) return "other subscription"

  const end = sub.current_period_end ? new Date(new Date(sub.current_period_end).getTime() + POLAR_GRACE_MS) : null
  const data = {
    payment_customer_id: sub.customer_id,
    payment_subscription_id: sub.id,
    last_webhook_event_at: eventAt,
    status: !paid ? "canceled" : sub.status === "trialing" ? "trialing" : "active",
    billing_cycle: sub.recurring_interval
      ? sub.recurring_interval === "year" ? "yearly" : "monthly"
      : extensionCycleForProduct(sub.product_id) ?? existing?.billing_cycle ?? "monthly",
    current_period_start: sub.current_period_start ? new Date(sub.current_period_start) : new Date(),
    current_period_end: end,
    ended_at: !paid ? new Date() : sub.cancel_at_period_end ? end : null,
  }
  await prisma.extensionSubscription.upsert({
    where: { user_id: userId },
    update: data,
    create: { user_id: userId, ...data },
  })
  return paid ? `extension ${sub.status}` : "extension ended"
}

/** Solo and Team include the extension, so stop Extension Pro renewing. */
async function stopExtensionProRenewal(userId: string) {
  try {
    const ext = await prisma.extensionSubscription.findUnique({ where: { user_id: userId } })
    if (!ext?.payment_subscription_id || ext.ended_at || !["active", "trialing"].includes(ext.status)) return
    // Polar's own webhook then records the end date.
    await polarRequest("PATCH", `/v1/subscriptions/${ext.payment_subscription_id}`, { cancel_at_period_end: true })
  } catch (error) {
    console.error("[polar] couldn't stop Extension Pro renewal", userId, error)
    await sendBillingAlertEmail("Extension Pro may be billed twice", [
      `Instroom user: ${userId}`,
      "They bought a workspace plan, which includes the extension, but canceling Extension Pro failed.",
      "Fix: cancel their Extension Pro subscription in Polar.",
    ]).catch(() => {})
  }
}

/** Writes a Polar subscription event to the account. Returns what it did. */
export async function applyPolarSubscription(sub: PolarSubscription, eventAt: Date): Promise<string> {
  if (await isExtensionSubscription(sub)) return applyExtensionSubscription(sub, eventAt)

  const { userId, email, byEmail } = await resolveUser(sub)
  if (!userId) {
    if (PAID_STATUSES.includes(sub.status)) await alertUnmatched(sub, email, "no Instroom account with this user id or email")
    return "no user"
  }
  if (byEmail && !sub.customer?.external_id) await linkPolarCustomer(sub.customer_id, userId)

  const existing = await prisma.userSubscription.findUnique({
    where: { user_id: userId },
    include: { plan: { select: { name: true } } },
  })
  if (existing?.last_webhook_event_at && existing.last_webhook_event_at > eventAt) return "stale"
  if (existing?.billing_provider === "shopify") return "shopify-billed"

  const mapped = planForProduct(sub.product_id)
  // A product this app doesn't sell must not reset the account to Basic.
  if (!mapped && existing?.payment_subscription_id !== sub.id) {
    if (PAID_STATUSES.includes(sub.status)) await alertUnmatched(sub, email, "unknown Polar product")
    return "unknown product"
  }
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
    // A free trial (e.g. approved early access) has no payment behind it.
    const freeTrial = existing?.status === "trialing" && !existing.payment_subscription_id
    const wasPaid =
      !!existing && existing.plan.name !== "basic" && ["active", "trialing"].includes(existing.status) && !freeTrial
    if (!wasPaid) await queueGhlPaid(userId, mapped.plan, sub.id, sub.created_at)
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
  if (paid) await stopExtensionProRenewal(userId)
  return paid ? `${mapped!.plan} ${sub.status}` : "basic"
}

/** Links a paid subscription bought outside the app's checkout; returns its plan or null. */
export async function linkExistingPolarSubscription(userId: string, email: string): Promise<PaidPlan | null> {
  const customers = await polarRequest<{ items: PolarCustomer[] }>(
    "GET", `/v1/customers/?email=${encodeURIComponent(email)}&limit=10`
  )
  for (const customer of customers.items ?? []) {
    if (customer.external_id && customer.external_id !== userId) continue
    const subs = await polarRequest<{ items: PolarSubscription[] }>(
      "GET", `/v1/subscriptions/?customer_id=${customer.id}&limit=20`
    )
    const sub = (subs.items ?? []).find((s) => PAID_STATUSES.includes(s.status) && planForProduct(s.product_id))
    if (!sub) continue
    if (!customer.external_id) await linkPolarCustomer(customer.id, userId)
    const result = await applyPolarSubscription(
      { ...sub, metadata: { ...(sub.metadata ?? {}), user_id: userId } },
      new Date()
    )
    if (result.startsWith("solo") || result.startsWith("team")) return result.split(" ")[0] as PaidPlan
  }
  return null
}

export async function hasActivePolarPlan(userId: string) {
  const sub = await prisma.userSubscription.findUnique({
    where: { user_id: userId },
    select: { billing_provider: true, status: true, plan: { select: { name: true } } },
  })
  return sub?.billing_provider === "polar" && ["active", "trialing"].includes(sub.status) && sub.plan.name !== "basic"
}
