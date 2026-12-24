// lib/extension-auth.ts
//
// Authentication for the Instroom Chrome extension.
//
// The extension cannot rely on the app's session cookie: it is httpOnly,
// SameSite=lax and dies 7 days after sign-in, and whether Chrome attaches it to
// a request from an extension service worker is not something to build on. So
// the extension holds its own bearer token, minted on /extension/connect while
// the user is signed in to the app.
//
// The token says WHO the caller is, nothing more. Which workspace they may act
// in is checked per request against Brand.owner_id / BrandMember (see
// getExtensionWorkspaceAccess), so a teammate removed from a workspace loses access
// to it at once, even though their token keeps working for their other ones.

import "server-only"
import crypto from "crypto"
import type { NextRequest } from "next/server"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { parseAccessOverrides, roleHasCapability } from "@/lib/role-capabilities"

/** Tokens live 90 days; the extension asks the user to reconnect after that. */
export const EXTENSION_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000

/** Live tokens kept per user; minting one more revokes the oldest. */
const MAX_ACTIVE_TOKENS_PER_USER = 10

/** last_used_at is refreshed at most this often, to avoid a write per call. */
const LAST_USED_WRITE_INTERVAL_MS = 5 * 60 * 1000

/** Prefix makes a leaked token recognisable in logs and secret scanners. */
const TOKEN_PREFIX = "inst_ext_"

export function hashExtensionToken(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex")
}

/**
 * Mint a new token for `userId`. Returns the RAW token, which is the only time
 * it exists anywhere — the database keeps its hash.
 */
export async function createExtensionToken(userId: string, label?: string | null) {
  const raw = TOKEN_PREFIX + crypto.randomBytes(32).toString("base64url")
  const now = new Date()
  const expiresAt = new Date(now.getTime() + EXTENSION_TOKEN_TTL_MS)

  const record = await prisma.extensionToken.create({
    data: {
      user_id: userId,
      token_hash: hashExtensionToken(raw),
      label: label?.trim().slice(0, 100) || null,
      expires_at: expiresAt,
    },
    select: { id: true, label: true, expires_at: true, created_at: true },
  })

  // Cap live tokens per user so repeated "Connect" clicks cannot pile up
  // credentials forever. Oldest beyond the cap are revoked, not deleted, so
  // Settings can still show them as revoked.
  const active = await prisma.extensionToken.findMany({
    where: { user_id: userId, revoked_at: null, expires_at: { gt: now } },
    orderBy: { created_at: "desc" },
    select: { id: true },
  })
  const excess = active.slice(MAX_ACTIVE_TOKENS_PER_USER).map((t) => t.id)
  if (excess.length) {
    await prisma.extensionToken.updateMany({
      where: { id: { in: excess } },
      data: { revoked_at: now },
    })
  }

  return { token: raw, ...record }
}

export type ExtensionUser = {
  id: string
  email: string
  name: string | null
  image: string | null
  tokenId: string
}

/**
 * Resolve the caller from `Authorization: Bearer <token>`.
 * Returns null for a missing, unknown, revoked or expired token, or a user who
 * no longer exists or is deactivated.
 */
export async function getExtensionUser(req: NextRequest | Request): Promise<ExtensionUser | null> {
  const header = req.headers.get("authorization") || ""
  const match = header.match(/^Bearer\s+(\S+)$/i)
  if (!match) return null
  const raw = match[1]
  if (!raw.startsWith(TOKEN_PREFIX) || raw.length > 200) return null

  const record = await prisma.extensionToken.findUnique({
    where: { token_hash: hashExtensionToken(raw) },
    select: { id: true, user_id: true, revoked_at: true, expires_at: true, last_used_at: true },
  })
  const now = new Date()
  if (!record || record.revoked_at || record.expires_at <= now) return null

  // No real FK onto User (MyISAM) — the user is re-read every time, so a
  // deleted or deactivated account cannot keep acting through its token.
  const user = await prisma.user.findUnique({
    where: { id: record.user_id },
    select: { id: true, email: true, name: true, image: true, is_active: true },
  })
  if (!user || !user.is_active) return null

  if (!record.last_used_at || now.getTime() - record.last_used_at.getTime() > LAST_USED_WRITE_INTERVAL_MS) {
    prisma.extensionToken
      .update({ where: { id: record.id }, data: { last_used_at: now } })
      .catch((err) => console.error("extension token last_used_at update failed:", err))
  }

  return { id: user.id, email: user.email, name: user.name, image: user.image, tokenId: record.id }
}

/** The 401 every extension route returns; the extension clears its token on it. */
export function extensionUnauthorized() {
  return NextResponse.json(
    { error: "Your Instroom extension is not connected. Please reconnect.", code: "extension_unauthorized" },
    { status: 401 }
  )
}

/** Plans that are not a paid workspace. */
const FREE_PLAN_NAMES = new Set(["basic"])

type SubscriptionLike = {
  status: string
  current_period_end: Date | null
  ended_at: Date | null
  plan: { name: string; display_name: string }
} | null

/**
 * Is this the subscription of a paid workspace? Active or trialing, not past
 * its period or end date, and on a paid plan (Solo/Team — not free Basic).
 * Trials count: a trial of a paid plan is how people try the extension.
 */
export function isPaidSubscription(sub: SubscriptionLike, now = new Date()): boolean {
  if (!sub) return false
  if (sub.status !== "active" && sub.status !== "trialing") return false
  if (sub.current_period_end && sub.current_period_end < now) return false
  if (sub.ended_at && sub.ended_at < now) return false
  return !FREE_PLAN_NAMES.has(sub.plan.name)
}

/**
 * Does this workspace's plan include "Add to list"? Any current plan does,
 * free Basic too; how many influencers fit is canAddInfluencer's job.
 */
export function planAllowsSaving(sub: SubscriptionLike, now = new Date()): boolean {
  if (isPaidSubscription(sub, now)) return true
  if (!sub || sub.status !== "active" || !FREE_PLAN_NAMES.has(sub.plan.name)) return false
  return !(sub.current_period_end && sub.current_period_end < now) && !(sub.ended_at && sub.ended_at < now)
}

export type ExtensionWorkspaceAccess =
  | { ok: true; brandId: string; brandName: string; role: string; isOwner: boolean }
  | { ok: false; status: number; code: string; error: string }

/**
 * Can `userId` add influencers to `brandId` from the extension?
 *
 *   1. owner, or a BrandMember of the workspace
 *   2. the workspace is active (members only — the owner gets the renew message)
 *   3. their role allows "manageInfluencers", after the owner's per-member
 *      access overrides (viewers can't; a member can be switched off)
 *   4. the workspace owner has a current plan (free Basic counts) —
 *      entitlements belong to the workspace, so a collab member uses the
 *      owner's subscription
 *
 * The influencer-count limit is checked separately (canAddInfluencer) because
 * it only applies to an add that creates a new list entry.
 */
export async function getExtensionWorkspaceAccess(
  userId: string,
  brandId: string
): Promise<ExtensionWorkspaceAccess> {
  const denied = { ok: false as const, status: 403, code: "no_access", error: "You don't have access to this workspace." }
  if (!brandId || typeof brandId !== "string") return denied

  const brand = await prisma.brand.findUnique({
    where: { id: brandId },
    select: { id: true, name: true, owner_id: true, is_active: true },
  })
  if (!brand) return denied

  const isOwner = brand.owner_id === userId
  let role = "owner"
  if (!isOwner) {
    const member = await prisma.brandMember.findUnique({
      where: { brand_id_user_id: { brand_id: brandId, user_id: userId } },
      select: { role: true, permissions: true },
    })
    if (!member) return denied
    if (!brand.is_active) {
      return { ok: false, status: 403, code: "workspace_inactive", error: "This workspace is unavailable." }
    }
    if (!roleHasCapability(member.role, "manageInfluencers", parseAccessOverrides(member.permissions))) {
      return {
        ok: false,
        status: 403,
        code: "no_permission",
        error: "Your role in this workspace can't add influencers. Ask the workspace owner for access.",
      }
    }
    role = member.role
  }

  const subscription = await prisma.userSubscription.findUnique({
    where: { user_id: brand.owner_id },
    select: {
      status: true,
      current_period_end: true,
      ended_at: true,
      plan: { select: { name: true, display_name: true } },
    },
  })
  if (!planAllowsSaving(subscription)) {
    return {
      ok: false,
      status: 403,
      code: "upgrade_required",
      error: isOwner
        ? "This workspace has no active plan. Choose one to add influencers."
        : "This workspace has no active plan. Ask the workspace owner to renew it.",
    }
  }

  return { ok: true, brandId, brandName: brand.name, role, isOwner }
}
