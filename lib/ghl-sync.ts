import "server-only"
import { after } from "next/server"
import { prisma, withDbRetry } from "@/lib/prisma"
import { sendBillingAlertEmail } from "@/lib/email"
import { addGhlTags, findOrCreateGhlContact, ghlErrorMessage, placeSalesCard, removeGhlTags } from "@/lib/ghl"

// INS-132: a new account gets a GHL contact and a card in "Signed up (free)".
// INS-131: Basic -> Solo/Team moves the customer's GHL card to "Paid".
// The request only saves a job; GHL is called after the response, and
// /api/cron/ghl-sync retries what failed.

type Plan = "solo" | "team"
const planTag = (plan: Plan) => `plan: ${plan}`
const FREE_TAG = "plan: basic"
const INVITED_TAG = "invited teammate"
const LEAD_SOURCE = "Website sign-up"
const isPlan = (v: unknown): v is Plan => v === "solo" || v === "team"

// Older than this ticket: Armand's own 19 Dec test payment gets no card.
const IGNORE_SUBSCRIPTIONS_BEFORE = new Date("2026-12-20T00:00:00Z")

const RETRY_MINUTES = [5, 15, 60, 180, 360, 720]
const MAX_ATTEMPTS = 20 // about a week
const ALERT_AT_ATTEMPT = 3
// While a job runs it isn't due, so two workers never handle it at once.
const LEASE_MS = 5 * 60 * 1000

const inMinutes = (m: number) => new Date(Date.now() + m * 60 * 1000)

function afterResponse(task: () => Promise<unknown>) {
  try {
    after(() => task().catch((error) => console.error("[ghl] sync run failed", error)))
  } catch {
    /* outside a request: the cron picks the job up */
  }
}

const isDuplicate = (error: unknown) => (error as { code?: string })?.code === "P2002"

/** Call right after creating an account. Never throws. */
export async function queueGhlSignup(user: { id: string; email: string }) {
  if (/@(armfulmedia\.com|instroom\.io)$/i.test(user.email.trim())) return
  try {
    await withDbRetry(async () => {
      // Read now: accepting the invitation deletes it.
      const invited = await prisma.brandInvitation.findFirst({
        where: { email: user.email.trim(), status: "pending", expires_at: { gt: new Date() } },
        select: { id: true },
      })
      await prisma.ghlSyncJob
        .create({ data: { user_id: user.id, kind: "signup", ref: invited ? "invited" : "account", plan: "basic" } })
        .catch((error) => {
          if (!isDuplicate(error)) throw error
        })
    })
    afterResponse(() => runGhlSyncJobs(5, user.id))
  } catch (error) {
    console.error("[ghl] couldn't save the sign-up sync", user.id, error)
    afterResponse(() =>
      sendBillingAlertEmail("New sign-up not added to GoHighLevel", [
        `Instroom user: ${user.id}`,
        "The sign-up worked, but the GoHighLevel update couldn't be saved for retry.",
        "Fix: add them to Instroom Sales by hand.",
      ])
    )
  }
}

/** Call when an account goes from Basic to a paid plan. Never throws. */
export async function queueGhlPaid(userId: string, plan: Plan, subscriptionId: string, subscribedAt?: string | null) {
  if (subscribedAt && new Date(subscribedAt) < IGNORE_SUBSCRIPTIONS_BEFORE) return
  try {
    const key = { user_id_kind: { user_id: userId, kind: "paid" } }
    await withDbRetry(async () => {
      const existing = await prisma.ghlSyncJob.findUnique({ where: key })
      if (existing?.ref === subscriptionId) return // same payment, sent again
      if (existing) {
        await prisma.ghlSyncJob.update({
          where: key,
          data: { ref: subscriptionId, plan, status: "pending", attempts: 0, next_attempt_at: new Date(), last_error: null },
        })
        return
      }
      await prisma.ghlSyncJob
        .create({ data: { user_id: userId, kind: "paid", ref: subscriptionId, plan } })
        .catch((error) => {
          // Another event for this payment saved it first.
          if (!isDuplicate(error)) throw error
        })
    })
    afterResponse(() => runGhlSyncJobs(5, userId))
  } catch (error) {
    console.error("[ghl] couldn't save the paid sync", userId, error)
    afterResponse(() =>
      sendBillingAlertEmail("GoHighLevel card not moved to Paid", [
        `Instroom user: ${userId}`,
        `Plan: ${plan}`,
        "The upgrade worked, but the GoHighLevel update couldn't be saved for retry.",
        "Fix: move their card to Paid by hand.",
      ])
    )
  }
}

async function syncJob(job: { user_id: string; kind: string; ref: string; plan: string }) {
  const user = await prisma.user.findUnique({ where: { id: job.user_id }, select: { email: true, name: true } })
  if (!user) return null // account deleted since
  const current = await prisma.userSubscription.findUnique({
    where: { user_id: job.user_id },
    select: { plan: { select: { name: true } } },
  })
  const currentPlan = isPlan(current?.plan.name) ? current.plan.name : null
  const cardName = user.name?.trim() || user.email
  const contactId = await findOrCreateGhlContact({ email: user.email, name: user.name })

  if (job.kind === "signup") {
    if (job.ref === "invited") {
      await addGhlTags(contactId, [INVITED_TAG])
      return { contactId, cardId: null }
    }
    // Already paid: that job owns the card and the plan tag.
    const paid = await prisma.ghlSyncJob.findUnique({
      where: { user_id_kind: { user_id: job.user_id, kind: "paid" } },
      select: { id: true },
    })
    if (paid) return { contactId, cardId: null }
    const cardId = await placeSalesCard(contactId, "signed_up", cardName, LEAD_SOURCE)
    // Approved early access starts on a Solo trial.
    await addGhlTags(contactId, [currentPlan ? planTag(currentPlan) : FREE_TAG])
    return { contactId, cardId }
  }

  // A late retry uses the plan they are on now.
  const plan = currentPlan ?? (job.plan as Plan)
  const cardId = await placeSalesCard(contactId, "paid", cardName, LEAD_SOURCE)
  await addGhlTags(contactId, [planTag(plan)])
  await removeGhlTags(contactId, [planTag(plan === "solo" ? "team" : "solo"), FREE_TAG])
  return { contactId, cardId }
}

async function alertFailure(job: { id: string; user_id: string; kind: string }, attempt: number, error: string) {
  const gaveUp = attempt >= MAX_ATTEMPTS
  if (job.kind === "signup") {
    // One broken key fails every sign-up: send one email, not one each.
    const others = await prisma.ghlSyncJob.count({
      where: { kind: "signup", id: { not: job.id }, status: { not: "synced" }, attempts: { gte: attempt } },
    })
    if (others > 0) return
  }
  const [subject, fix] =
    job.kind === "signup"
      ? ["New sign-ups not reaching GoHighLevel", "Add them to Instroom Sales by hand. Every one is in the GhlSyncJob table."]
      : ["GoHighLevel card not moved to Paid", "Move their card to Paid by hand."]
  await sendBillingAlertEmail(subject, [
    `Instroom user: ${job.user_id}`,
    `Error: ${error}`,
    gaveUp ? `Retries have stopped. ${fix}` : "Instroom keeps retrying. If the error mentions the key or its scopes, update GHL_API_KEY.",
  ])
}

/** Runs the jobs that are due, `firstUserId`'s before the backlog. */
export async function runGhlSyncJobs(limit = 10, firstUserId?: string) {
  const summary = { synced: 0, failed: 0 }
  const isDue = { status: "pending", next_attempt_at: { lte: new Date() } }
  const own = firstUserId
    ? await prisma.ghlSyncJob.findMany({ where: { ...isDue, user_id: firstUserId }, orderBy: { created_at: "asc" } })
    : []
  const backlog = await prisma.ghlSyncJob.findMany({ where: isDue, orderBy: { next_attempt_at: "asc" }, take: limit })
  const due = [...own, ...backlog.filter((job) => !own.some((o) => o.id === job.id))]

  for (const job of due) {
    const attempt = job.attempts + 1
    const claimed = await prisma.ghlSyncJob.updateMany({
      where: { id: job.id, status: "pending", attempts: job.attempts, next_attempt_at: { lte: new Date() } },
      data: { attempts: attempt, next_attempt_at: new Date(Date.now() + LEASE_MS) },
    })
    if (claimed.count !== 1) continue

    // `ref` in each update: a newer payment queued meanwhile isn't overwritten.
    const mine = { id: job.id, ref: job.ref }
    try {
      const done = await syncJob(job)
      await prisma.ghlSyncJob.updateMany({
        where: mine,
        data: {
          status: "synced",
          synced_at: new Date(),
          last_error: null,
          ...(done ? { ghl_contact_id: done.contactId, ghl_card_id: done.cardId } : {}),
        },
      })
      summary.synced++
    } catch (err) {
      const error = ghlErrorMessage(err)
      const gaveUp = attempt >= MAX_ATTEMPTS
      console.error(`[ghl] ${job.kind} sync FAILED for user ${job.user_id} (attempt ${attempt}): ${error}`)
      await prisma.ghlSyncJob.updateMany({
        where: mine,
        data: {
          status: gaveUp ? "failed" : "pending",
          last_error: error.slice(0, 2000),
          next_attempt_at: inMinutes(RETRY_MINUTES[Math.min(attempt - 1, RETRY_MINUTES.length - 1)]),
        },
      })
      summary.failed++
      if (attempt === ALERT_AT_ATTEMPT || gaveUp) {
        await alertFailure(job, attempt, error).catch(() => {})
      }
    }
  }
  return summary
}
