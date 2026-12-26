// lib/extension-credits.ts
//
// Who the Chrome extension's caller is, how many profile checks they get, and
// the charging itself.
//
//   anonymous   no account              25, one time
//   free        signed in, no plan      1,000, one time (includes the 25)
//   pro         Extension Pro           fair-use limit per month
//   workspace   owns or belongs to a    no limit
//               paid Solo/Team workspace
//
// Checking the same profile again is free. Charging uses single conditional
// UPDATEs, so parallel requests can't spend past a limit.

import "server-only"
import crypto from "crypto"
import type { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { isPaidSubscription } from "@/lib/extension-auth"
import { isExtensionProOnSale } from "@/lib/polar"

export const ANONYMOUS_CREDITS = 25
export const FREE_CREDITS = 1000

function numberFromEnv(name: string, fallback: number) {
  const value = Number(process.env[name])
  return Number.isInteger(value) && value > 0 ? value : fallback
}

/** Extension Pro's monthly fair-use limit. */
const proMonthlyLimit = () => numberFromEnv("EXTENSION_PRO_MONTHLY_LIMIT", 5000)

/** New no-account trials one network can start per day. */
const trialsPerIpPerDay = () => numberFromEnv("EXTENSION_TRIALS_PER_IP_PER_DAY", 10)

/** A pending lookup older than this was cut off; its credit stays spent. */
const PENDING_MS = 60_000

export type ExtensionTier = "anonymous" | "free" | "pro" | "workspace"

export type CreditStatus = {
  tier: ExtensionTier
  used: number
  /** null = no limit. */
  limit: number | null
  remaining: number | null
  period: "once" | "month"
  /** The button the extension shows under the credits, if any. */
  action: { label: string; path: string } | null
}

type Caller =
  | { ok: true; accountId: string; tier: ExtensionTier; limit: number | null }
  | { ok: false; status: number; code: string; error: string }

const SIGNUP_ACTION = { label: "Sign up free for 1,000 credits", path: "/signup?next=/extension/connect" }
const SIGNIN_ACTION = { label: "Sign in to continue", path: "/extension/connect" }
const PRO_ACTION = { label: "Upgrade to Extension Pro", path: "/extension/pro" }

export function currentPeriod(now = new Date()) {
  return now.toISOString().slice(0, 7)
}

/** Is this Extension Pro subscription usable right now? */
export function isExtensionProActive(
  sub: { status: string; current_period_end: Date | null; ended_at: Date | null } | null,
  now = new Date()
) {
  if (!sub || (sub.status !== "active" && sub.status !== "trialing")) return false
  if (sub.current_period_end && sub.current_period_end < now) return false
  return !(sub.ended_at && sub.ended_at < now)
}

/** Workspace plan first, then Extension Pro, then free. */
export async function getExtensionTier(userId: string): Promise<Exclude<ExtensionTier, "anonymous">> {
  const [memberships, pro] = await Promise.all([
    prisma.brandMember.findMany({
      where: { user_id: userId },
      select: { brand: { select: { owner_id: true, is_active: true } } },
    }),
    prisma.extensionSubscription.findUnique({
      where: { user_id: userId },
      select: { status: true, current_period_end: true, ended_at: true },
    }),
  ])

  const payerIds = new Set([userId])
  for (const m of memberships) if (m.brand?.is_active) payerIds.add(m.brand.owner_id)

  const subscriptions = await prisma.userSubscription.findMany({
    where: { user_id: { in: [...payerIds] } },
    select: {
      status: true,
      current_period_end: true,
      ended_at: true,
      plan: { select: { name: true, display_name: true } },
    },
  })
  if (subscriptions.some((s) => isPaidSubscription(s))) return "workspace"
  return isExtensionProActive(pro) ? "pro" : "free"
}

function limitFor(tier: ExtensionTier): number | null {
  if (tier === "workspace") return null
  if (tier === "pro") return proMonthlyLimit()
  return tier === "free" ? FREE_CREDITS : ANONYMOUS_CREDITS
}

const isPaidTier = (tier: ExtensionTier) => tier === "pro" || tier === "workspace"

/** The install id the extension made on first run, as an owner key. */
export function installKey(req: Request): string | null {
  const id = req.headers.get("x-instroom-install") || ""
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null
  return "install:" + crypto.createHash("sha256").update(id.toLowerCase()).digest("hex")
}

function ipHash(req: NextRequest): string | null {
  const ip = req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]
  if (!ip?.trim()) return null
  return crypto.createHmac("sha256", process.env.NEXTAUTH_SECRET || "").update(ip.trim()).digest("hex")
}

/** Move an install's trial credits onto the account, once. */
async function mergeInstall(key: string, accountId: string) {
  const trial = await prisma.extensionCreditAccount.findUnique({
    where: { owner_key: key },
    select: { id: true, merged_into_id: true },
  })
  if (!trial || trial.merged_into_id) return

  // One statement: the credits are added and the trial closed together, or not.
  const claimed = await prisma.$executeRaw`
    UPDATE ExtensionCreditAccount trial
    JOIN ExtensionCreditAccount account ON account.id = ${accountId}
    SET account.credits_used = account.credits_used + trial.credits_used,
        trial.merged_into_id = account.id
    WHERE trial.id = ${trial.id} AND trial.merged_into_id IS NULL`
  if (claimed) {
    // Profiles checked during the trial stay free to check again.
    await prisma.$executeRaw`
      UPDATE IGNORE ExtensionLookup SET account_id = ${accountId}
      WHERE account_id = ${trial.id} AND status = 'done'`
  }
}

/** Find (or open) the caller's credit account. `userId` null = no account. */
export async function resolveCreditCaller(req: NextRequest, userId: string | null): Promise<Caller> {
  const install = installKey(req)

  if (userId) {
    const ownerKey = `user:${userId}`
    const tierPromise = getExtensionTier(userId)
    let account = await prisma.extensionCreditAccount.findUnique({ where: { owner_key: ownerKey }, select: { id: true } })
    if (!account) {
      await prisma.extensionCreditAccount.createMany({
        data: [{ owner_key: ownerKey, user_id: userId }],
        skipDuplicates: true,
      })
      account = await prisma.extensionCreditAccount.findUniqueOrThrow({ where: { owner_key: ownerKey }, select: { id: true } })
    }
    if (install) await mergeInstall(install, account.id)
    const tier = await tierPromise
    return { ok: true, accountId: account.id, tier, limit: limitFor(tier) }
  }

  if (!install) {
    return { ok: false, status: 400, code: "invalid_install", error: "Please update or reinstall the Instroom extension." }
  }

  const existing = await prisma.extensionCreditAccount.findUnique({
    where: { owner_key: install },
    select: { id: true, merged_into_id: true },
  })
  if (existing) {
    // Already used to sign up: no second trial after signing out.
    if (existing.merged_into_id) {
      return { ok: false, status: 403, code: "signin_required", error: "Sign in to Instroom to keep using your credits." }
    }
    return { ok: true, accountId: existing.id, tier: "anonymous", limit: ANONYMOUS_CREDITS }
  }

  const ip = ipHash(req)
  if (ip) {
    const started = await prisma.extensionCreditAccount.count({
      where: { created_ip_hash: ip, created_at: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
    })
    if (started >= trialsPerIpPerDay()) {
      return { ok: false, status: 403, code: "signup_required", error: "Sign up free to start checking profiles." }
    }
  }
  await prisma.extensionCreditAccount.createMany({
    data: [{ owner_key: install, created_ip_hash: ip }],
    skipDuplicates: true,
  })
  const created = await prisma.extensionCreditAccount.findUniqueOrThrow({ where: { owner_key: install }, select: { id: true } })
  return { ok: true, accountId: created.id, tier: "anonymous", limit: ANONYMOUS_CREDITS }
}

/** What the extension shows when a caller has no usable account. */
export function blockedStatus(code: string): CreditStatus {
  return {
    tier: "anonymous",
    used: ANONYMOUS_CREDITS,
    limit: ANONYMOUS_CREDITS,
    remaining: 0,
    period: "once",
    action: code === "signin_required" ? SIGNIN_ACTION : SIGNUP_ACTION,
  }
}

export async function getCreditStatus(caller: Extract<Caller, { ok: true }>): Promise<CreditStatus> {
  const account = await prisma.extensionCreditAccount.findUniqueOrThrow({
    where: { id: caller.accountId },
    select: { credits_used: true, paid_period: true, paid_used: true },
  })
  const paid = isPaidTier(caller.tier)
  const used = paid ? (account.paid_period === currentPeriod() ? account.paid_used : 0) : account.credits_used
  return {
    tier: caller.tier,
    used,
    limit: caller.limit,
    remaining: caller.limit === null ? null : Math.max(0, caller.limit - used),
    period: paid ? "month" : "once",
    action: caller.tier === "anonymous" ? SIGNUP_ACTION : caller.tier === "free" && isExtensionProOnSale() ? PRO_ACTION : null,
  }
}

export type Reservation =
  | { result: "charged"; lookupId: string; accountId: string; chargedTo: "free" | "paid"; period: string }
  | { result: "already_paid" }
  | { result: "in_progress" }
  | { result: "limit_reached" }

/** Take one credit for this profile before looking it up. */
export async function reserveLookup(
  caller: Extract<Caller, { ok: true }>,
  platform: string,
  handle: string
): Promise<Reservation> {
  const { accountId, limit } = caller
  const chargedTo = isPaidTier(caller.tier) ? "paid" : "free"
  const key = { account_id: accountId, platform, handle }

  // The unique key lets exactly one request own a new profile.
  const inserted = await prisma.extensionLookup.createMany({
    data: [{ ...key, charged_to: chargedTo }],
    skipDuplicates: true,
  })
  const row = await prisma.extensionLookup.findUnique({ where: { account_id_platform_handle: key } })
  if (!row) return { result: "in_progress" } // refunded a moment ago by a parallel request
  if (inserted.count === 0) {
    const fresh = Date.now() - row.created_at.getTime() < PENDING_MS
    return { result: row.status === "pending" && fresh ? "in_progress" : "already_paid" }
  }

  const period = currentPeriod()
  let charged: number
  try {
    if (chargedTo === "free") {
      charged = await prisma.$executeRaw`
        UPDATE ExtensionCreditAccount
        SET credits_used = credits_used + 1, updated_at = NOW(3)
        WHERE id = ${accountId} AND merged_into_id IS NULL AND credits_used < ${limit ?? 0}`
    } else {
      // MySQL assigns left to right: paid_used reads the old paid_period.
      const cap = limit ?? 2_000_000_000
      charged = await prisma.$executeRaw`
        UPDATE ExtensionCreditAccount
        SET paid_used = IF(paid_period = ${period}, paid_used, 0) + 1,
            paid_period = ${period},
            updated_at = NOW(3)
        WHERE id = ${accountId} AND (paid_period <> ${period} OR paid_used < ${cap})`
    }
  } catch (error) {
    await prisma.extensionLookup.deleteMany({ where: { id: row.id } }).catch(() => {})
    throw error
  }
  if (!charged) {
    await prisma.extensionLookup.deleteMany({ where: { id: row.id } })
    return { result: "limit_reached" }
  }
  return { result: "charged", lookupId: row.id, accountId, chargedTo, period }
}

export async function completeLookup(reservation: Reservation) {
  if (reservation.result !== "charged") return
  await prisma.extensionLookup.updateMany({ where: { id: reservation.lookupId }, data: { status: "done" } })
}

/** Give the credit back after a failed lookup. */
export async function refundLookup(reservation: Reservation) {
  if (reservation.result !== "charged") return
  const { lookupId, accountId, chargedTo, period } = reservation
  // Only the request that removes the row refunds, so it can't happen twice.
  const removed = await prisma.extensionLookup.deleteMany({ where: { id: lookupId, status: "pending" } })
  if (!removed.count) return
  if (chargedTo === "free") {
    // The trial may have moved to an account while the lookup ran.
    await prisma.$executeRaw`
      UPDATE ExtensionCreditAccount account
      JOIN ExtensionCreditAccount origin ON origin.id = ${accountId}
      SET account.credits_used = account.credits_used - 1
      WHERE account.id = COALESCE(origin.merged_into_id, origin.id) AND account.credits_used > 0`
  } else {
    await prisma.$executeRaw`
      UPDATE ExtensionCreditAccount SET paid_used = paid_used - 1, updated_at = NOW(3)
      WHERE id = ${accountId} AND paid_period = ${period} AND paid_used > 0`
  }
}

/** No foreign keys onto User, so a deleted account is cleaned up here. */
export async function deleteExtensionBillingData(userId: string) {
  try {
    const accounts = await prisma.extensionCreditAccount.findMany({ where: { user_id: userId }, select: { id: true } })
    const ids = accounts.map((a) => a.id)
    await prisma.extensionLookup.deleteMany({ where: { account_id: { in: ids } } })
    await prisma.extensionCreditAccount.deleteMany({ where: { id: { in: ids } } })
    await prisma.extensionSubscription.deleteMany({ where: { user_id: userId } })
  } catch (error) {
    console.error("extension billing cleanup failed:", error)
  }
}
