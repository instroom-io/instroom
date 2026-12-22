import "server-only"

// ─── UGC upload link (INS-049) ───────────────────────────────────────────────
// Each UGC creator gets a private upload page, instroom.io/u/<code>, no sign-in.
// Files go to "<brand folder>/UGC uploads/<handle>" in the brand's connected
// Google Drive. The browser sends the bytes straight to Google through a
// resumable session we open (lib/google-drive.ts startResumableUpload), so large
// videos never pass through our server; we only record the finished file.
//
// The code is <brandInfluencerId>.<HMAC>, signed with the link version kept on
// product_details.uploadLink.v: "New link" bumps the version and the old link
// stops working. No database table, no migration.

import crypto from "crypto"
import { prisma } from "@/lib/prisma"
import { logActivity } from "@/lib/activity-log"
import { collabOf, collabTypeOf } from "@/lib/collab-types"
import { getDeliverables } from "@/lib/deliverables"
import { readReceived, type ReceivedItem } from "@/lib/content-received"
import { ensureFolder, getDriveConnection, type DriveConnection } from "@/lib/google-drive"
import { parseDetails, postTrackerColumn } from "@/lib/post-tracker/apply"
import { mapClosedToPipelineFields } from "@/lib/post-tracker-status"
import { clearNoPostMarkers } from "@/lib/post-tracker/no-post"
import { ALL_POSTS_DELIVERED_SOURCE, postsProgress } from "@/lib/post-tracker/completion"
import { brandOwnerId, logStageMove } from "@/lib/stage-history"

export const UPLOAD_ACTION = "posttracker.content_received"
const UPLOADS_FOLDER = "UGC uploads"

function secret(): string {
  const s = process.env.UGC_UPLOAD_SECRET || process.env.NEXTAUTH_SECRET
  if (!s) throw new Error("UGC_UPLOAD_SECRET or NEXTAUTH_SECRET must be set")
  return s
}

function linkVersion(details: Record<string, unknown> | null): number {
  const v = (details?.uploadLink as { v?: unknown } | undefined)?.v
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 1
}

function sign(brandInfluencerId: string, version: number): string {
  return crypto.createHmac("sha256", secret()).update(`ugc-upload:${brandInfluencerId}:${version}`).digest("base64url").slice(0, 24)
}

export function uploadCode(brandInfluencerId: string, details: Record<string, unknown> | null): string {
  return `${brandInfluencerId}.${sign(brandInfluencerId, linkVersion(details))}`
}

export function uploadPath(code: string): string {
  return `/u/${code}`
}

export type UploadContext = {
  brandInfluencerId: string
  brandId: string
  brandName: string
  handle: string
  details: Record<string, unknown>
  isUgc: boolean
  received: ReceivedItem[]
}

/** The creator and brand behind a code, or null when the code is wrong or was replaced. */
export async function resolveUploadCode(code: string | null | undefined): Promise<UploadContext | null> {
  if (!code) return null
  const [id, sig] = code.split(".")
  if (!id || !sig || id.length > 30) return null
  const row = await prisma.brandInfluencer.findUnique({
    where: { id },
    select: {
      id: true, brand_id: true, product_details: true,
      brand: { select: { name: true } },
      influencer: { select: { handle: true } },
    },
  })
  if (!row) return null
  const details = parseDetails(row.product_details) ?? {}
  const expected = Buffer.from(sign(row.id, linkVersion(details)))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null
  return {
    brandInfluencerId: row.id,
    brandId: row.brand_id,
    brandName: row.brand?.name ?? "the brand",
    handle: (row.influencer?.handle ?? "creator").replace(/^@/, ""),
    details,
    isUgc: collabTypeOf(details) === "ugc",
    received: readReceived(details),
  }
}

/** Bump the link version: the current link stops working, a new one is returned. */
export async function rotateUploadLink(brandInfluencerId: string): Promise<string> {
  return updateDetails(brandInfluencerId, (d) => {
    d.uploadLink = { v: linkVersion(d) + 1, rotatedAt: new Date().toISOString() }
  }).then((d) => uploadCode(brandInfluencerId, d))
}

/**
 * Read-modify-write of product_details that doesn't lose a concurrent write:
 * only saved when the row still holds what was read, otherwise retried.
 * Several files finishing at once each add their own entry this way.
 */
export async function updateDetails(
  brandInfluencerId: string,
  change: (details: Record<string, unknown>) => void
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await prisma.brandInfluencer.findUnique({ where: { id: brandInfluencerId }, select: { product_details: true } })
    if (!row) throw new Error("Creator not found")
    const details = parseDetails(row.product_details) ?? {}
    change(details)
    const next = JSON.stringify(details)
    const res = await prisma.brandInfluencer.updateMany({
      where: { id: brandInfluencerId, product_details: row.product_details },
      data: { product_details: next, updated_at: new Date() },
    })
    if (res.count === 1) return details
    await new Promise((r) => setTimeout(r, 50 * (attempt + 1)))
  }
  throw new Error("Couldn't save, please try again")
}

/** The creator's own folder in the brand's Drive, created on first upload. */
export async function creatorFolder(ctx: UploadContext, conn: DriveConnection): Promise<string> {
  const saved = (ctx.details.uploadLink as { folderId?: unknown } | undefined)?.folderId
  if (typeof saved === "string" && saved) return saved
  const parent = await ensureFolder(conn.accessToken, UPLOADS_FOLDER, conn.folderId)
  const folderId = await ensureFolder(conn.accessToken, `@${ctx.handle}`, parent)
  await updateDetails(ctx.brandInfluencerId, (d) => {
    d.uploadLink = { ...((d.uploadLink as object) ?? {}), v: linkVersion(d), folderId }
  })
  return folderId
}

export { getDriveConnection }

/**
 * Add a received file or link. A UGC deal's next open content slot (no post
 * link, no content yet) takes it, so "Content: 1 of 2" moves on; the first one
 * also starts the usage-rights clock (contentReceivedAt, INS-040).
 */
export async function recordReceived(
  ctx: Pick<UploadContext, "brandInfluencerId" | "brandId">,
  item: ReceivedItem,
  actor: { userId: string | null }
): Promise<ReceivedItem[]> {
  let filledSlot = false
  const details = await updateDetails(ctx.brandInfluencerId, (d) => {
    const list = readReceived(d)
    if (list.some((x) => x.id === item.id)) return
    d.contentReceived = [...list, item]
    if (!d.contentReceivedAt) d.contentReceivedAt = item.at
    const pc = d.paidCollab as { deliverables?: unknown } | undefined
    const slots = getDeliverables(pc)
    const open = slots.findIndex((s) => !(s.postUrl ?? "").trim() && !(s.driveLink ?? "").trim())
    if (open >= 0 && collabTypeOf(d) === "ugc") {
      slots[open] = { ...slots[open], driveLink: item.url }
      d.paidCollab = { ...(pc ?? {}), deliverables: slots }
      filledSlot = true
    }
  })

  // UGC without Affiliate delivers content, not posts (INS-048): content in
  // moves the card to "Posted / Content received", and to Completed once every
  // content piece owed is in.
  await moveOnContentReceived(ctx.brandInfluencerId, ctx.brandId)

  // History is written by a person; a creator upload is logged under the brand
  // owner, marked as coming from the creator's link.
  const userId = actor.userId ?? (await prisma.brand.findUnique({ where: { id: ctx.brandId }, select: { owner_id: true } }))?.owner_id
  if (userId) {
    await logActivity({
      brandId: ctx.brandId,
      userId,
      action: UPLOAD_ACTION,
      entityType: "brand_influencer",
      entityId: ctx.brandInfluencerId,
      details: {
        name: item.name, kind: item.kind, url: item.url, size: item.size,
        filledSlot,
        // Shown in History as "Automatic: Creator upload link".
        ...(actor.userId ? {} : { automatic: true, source: "Creator upload link" }),
      },
    })
  }
  return readReceived(details)
}

const CONTENT_SOURCE = "Content received"

/**
 * Delivered / No post → Posted (shown as "Posted / Content received") when a
 * UGC-without-Affiliate creator's content arrives, then → Completed when all
 * content owed is in. Same writes as a detected post (lib/post-tracker/apply).
 */
export async function moveOnContentReceived(brandInfluencerId: string, brandId: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await prisma.brandInfluencer.findUnique({
      where: { id: brandInfluencerId },
      select: { stage: true, product_details: true, shipped_at: true, delivered_at: true, posted_at: true, post_url: true, updated_at: true },
    })
    if (!row) return
    const details = parseDetails(row.product_details) ?? {}
    const collab = collabOf(details)
    if (collab?.type !== "ugc" || collab.affiliate) return
    const column = postTrackerColumn(row.stage ?? 0, details)
    const data: Record<string, unknown> = {}
    const moving = column === "Delivered" || column === "No post"
    if (moving) {
      clearNoPostMarkers(details)
      delete details.deliveredSince
      Object.assign(data, mapClosedToPipelineFields("Posted", {
        shipped_at: row.shipped_at, delivered_at: row.delivered_at, posted_at: row.posted_at,
      }))
      details.closedStatus = "Posted"
      details.completed = false
    }
    const autoCompleted =
      details.closedStatus === "Posted" && details.completed !== true &&
      postsProgress(details.paidCollab, row.post_url, true, String(details.driveLink ?? "")).complete
    if (autoCompleted) details.completed = true
    if (!moving && !autoCompleted) return
    data.product_details = JSON.stringify(details)
    const res = await prisma.brandInfluencer.updateMany({
      where: { id: brandInfluencerId, brand_id: brandId, updated_at: row.updated_at },
      data,
    })
    if (res.count === 0) { await new Promise((r) => setTimeout(r, 50 * (attempt + 1))); continue }
    const ownerId = await brandOwnerId(brandId)
    if (ownerId && moving && column) {
      await logStageMove({ brandId, userId: ownerId, action: "posttracker.stage_changed", entityId: brandInfluencerId, from: column, to: "Posted", automaticSource: CONTENT_SOURCE })
    }
    if (ownerId && autoCompleted) {
      await logStageMove({ brandId, userId: ownerId, action: "posttracker.stage_changed", entityId: brandInfluencerId, from: "Posted", to: "Completed", automaticSource: ALL_POSTS_DELIVERED_SOURCE })
    }
    return
  }
}
