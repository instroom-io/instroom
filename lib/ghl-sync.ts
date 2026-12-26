import "server-only"
import { after } from "next/server"
import { prisma, withDbRetry } from "@/lib/prisma"
import { sendBillingAlertEmail } from "@/lib/email"
import { addGhlTags, findOrCreateGhlContact, ghlErrorMessage, putSalesCardInPaid, removeGhlTags } from "@/lib/ghl"

// INS-131: Basic -> Solo/Team moves the customer's GHL card to "Paid".
// The upgrade only saves a job; GHL is called after the response, and
// /api/cron/ghl-sync retries what failed.

type Plan = "solo" | "team"
const planTag = (plan: Plan) => `plan: ${plan}`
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
          if ((error as { code?: string })?.code !== "P2002") throw error
        })
    })
    afterResponse(() => runGhlSyncJobs())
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

async function syncPaid(job: { user_id: string; plan: string }) {
  const user = await prisma.user.findUnique({ where: { id: job.user_id }, select: { email: true, name: true } })
  if (!user) return null // account deleted since
  const current = await prisma.userSubscription.findUnique({
    where: { user_id: job.user_id },
    select: { plan: { select: { name: true } } },
  })
  // A late retry uses the plan they are on now.
  const plan = isPlan(current?.plan.name) ? current.plan.name : (job.plan as Plan)

  const contactId = await findOrCreateGhlContact({ email: user.email, name: user.name })
  const cardId = await putSalesCardInPaid(contactId, user.name?.trim() || user.email, "Website sign-up")
  await addGhlTags(contactId, [planTag(plan)])
  await removeGhlTags(contactId, [planTag(plan === "solo" ? "team" : "solo")])
  return { contactId, cardId }
}

/** Runs the jobs that are due. */
export async function runGhlSyncJobs(limit = 10) {
  const summary = { synced: 0, failed: 0 }
  const due = await prisma.ghlSyncJob.findMany({
    where: { status: "pending", next_attempt_at: { lte: new Date() } },
    orderBy: { next_attempt_at: "asc" },
    take: limit,
  })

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
      const done = await syncPaid(job)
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
      console.error(`[ghl] paid sync FAILED for user ${job.user_id} (attempt ${attempt}): ${error}`)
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
        await sendBillingAlertEmail("GoHighLevel card not moved to Paid", [
          `Instroom user: ${job.user_id}`,
          `Plan: ${job.plan}`,
          `Error: ${error}`,
          gaveUp ? "Retries have stopped. Move their card to Paid by hand." : "Instroom keeps retrying. If the error mentions the key or its scopes, update GHL_API_KEY.",
        ]).catch(() => {})
      }
    }
  }
  return summary
}
