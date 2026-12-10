// ─── A post went up: flag it for review and tell the brand ───────────────────
// INS-012. Every new post — found by Automatic Post Detection or added by hand
// on the Post tab — puts the card into review and notifies the brand's team.
//
//   product_details.needsReview = true   → "Needs review" badge on the card
//
// The flag is cleared once someone sets the post's Content Status to Approved
// or Revision Requested (see clearReviewIfDone). It is its own flag rather than
// read off contentStatus, because a new deliverable starts at "pending" too
// (blankDeliverable), so "pending" alone cannot say a post is waiting.

import { prisma } from "@/lib/prisma"
import { sendNotification } from "@/lib/notifications"
import { getDeliverables } from "@/lib/deliverables"

/** Content Status values that count as "someone reviewed it". */
const REVIEWED = new Set(["approved", "revision_requested"])

/**
 * Clears needsReview once every deliverable that has a post link carries a
 * reviewed Content Status (N/A is ignored). Mutates `details`.
 */
export function clearReviewIfDone(details: Record<string, unknown>, rollupContentStatus?: unknown): void {
  if (details.needsReview !== true) return
  if (typeof rollupContentStatus === "string" && REVIEWED.has(rollupContentStatus)) {
    delete details.needsReview
    return
  }
  const relevant = getDeliverables(details.paidCollab)
    .filter((d) => (d.postUrl ?? "").trim() && d.contentStatus !== "n_a")
  if (relevant.length > 0 && relevant.every((d) => REVIEWED.has(String(d.contentStatus ?? "")))) {
    delete details.needsReview
  }
}

/**
 * Notifies everyone on the brand (owner + members) that a post was added.
 * `actorUserId` — the person who added it by hand — is not notified.
 * Email follows each person's "Post detected" preference; the bell always gets it.
 */
export async function notifyPostAdded(params: {
  brandId: string
  brandInfluencerId: string
  source: "detected" | "manual"
  actorUserId?: string
}): Promise<void> {
  const { brandId, brandInfluencerId, source, actorUserId } = params
  try {
    const [bi, brand, members] = await Promise.all([
      prisma.brandInfluencer.findFirst({
        where: { id: brandInfluencerId, brand_id: brandId },
        select: { influencer: { select: { full_name: true, handle: true, platform: true } } },
      }),
      prisma.brand.findUnique({ where: { id: brandId }, select: { owner_id: true, name: true } }),
      prisma.brandMember.findMany({ where: { brand_id: brandId }, select: { user_id: true } }),
    ])
    if (!bi || !brand) return

    const who = bi.influencer?.full_name || (bi.influencer?.handle ? `@${bi.influencer.handle}` : "An influencer")
    const platform = bi.influencer?.platform ? ` on ${platform_label(bi.influencer.platform)}` : ""
    const title = source === "detected" ? `${who} posted${platform}` : `Post added for ${who}`
    const message = source === "detected"
      ? `Automatic Post Detection found a new post from ${who} for ${brand.name}. Review it in Post Tracker and set its Content Status.`
      : `A post from ${who} was added to Post Tracker for ${brand.name}. Review it and set its Content Status.`
    const appUrl = process.env.NEXTAUTH_URL ?? ""
    const actionUrl = `${appUrl}/dashboard/post-tracker?brandId=${brandId}`

    const recipients = new Set([brand.owner_id, ...members.map((m) => m.user_id)])
    if (actorUserId) recipients.delete(actorUserId)

    await Promise.allSettled(
      [...recipients].map((userId) =>
        sendNotification({ userId, type: "post_detected", title, message, actionUrl })
      )
    )
  } catch (e) {
    console.error("notifyPostAdded failed:", e)
  }
}

function platform_label(p: string): string {
  const v = p.toLowerCase()
  if (v === "instagram") return "Instagram"
  if (v === "tiktok") return "TikTok"
  if (v === "youtube") return "YouTube"
  return p
}
