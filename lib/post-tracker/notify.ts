import "server-only"

import { prisma } from "@/lib/prisma"
import { sendNotification, type NotifType } from "@/lib/notifications"

async function notifyBrandTeam(
  brandId: string,
  brandInfluencerId: string,
  type: NotifType,
  build: (name: string, brandName: string) => { title: string; message: string },
  excludeUserId?: string
): Promise<void> {
  try {
    const [row, brand] = await Promise.all([
      prisma.brandInfluencer.findFirst({
        where: { id: brandInfluencerId, brand_id: brandId },
        select: { influencer: { select: { full_name: true, handle: true } } },
      }),
      prisma.brand.findUnique({
        where: { id: brandId },
        select: { name: true, owner_id: true, members: { select: { user_id: true } } },
      }),
    ])
    if (!row || !brand) return

    const name = row.influencer.full_name || (row.influencer.handle ? `@${row.influencer.handle}` : "An influencer")
    const { title, message } = build(name, brand.name ? ` (${brand.name})` : "")
    const appUrl = process.env.NEXTAUTH_URL ?? ""
    const actionUrl = `${appUrl}/dashboard/post-tracker?brandId=${encodeURIComponent(brandId)}&open=${encodeURIComponent(brandInfluencerId)}`

    const userIds = new Set([brand.owner_id, ...brand.members.map((m) => m.user_id)].filter(Boolean))
    if (excludeUserId) userIds.delete(excludeUserId)

    await Promise.allSettled(
      [...userIds].map((userId) => sendNotification({ userId, type, title, message, actionUrl }))
    )
  } catch (err) {
    console.error(`[post-notify] ${type} failed:`, err)
  }
}

export function notifyPostLanded(
  brandId: string,
  brandInfluencerId: string,
  opts: { detected: boolean; postUrl?: string | null; excludeUserId?: string }
): Promise<void> {
  return notifyBrandTeam(brandId, brandInfluencerId, "post_detected", (name, brand) => ({
    title: `New post from ${name}`,
    message:
      `${opts.detected ? "We detected a new post from" : "A post was added for"} ${name}${brand}. ` +
      `It's marked "Needs review" in the Post Tracker.` +
      (opts.postUrl ? ` Post: ${opts.postUrl}` : ""),
  }), opts.excludeUserId)
}

export function notifyUsageRightsEnding(
  brandId: string,
  brandInfluencerId: string,
  opts: { endLabel: string; daysLeft: number }
): Promise<void> {
  return notifyBrandTeam(brandId, brandInfluencerId, "usage_rights_ending", (name, brand) => ({
    title: `Usage rights for ${name} end ${opts.daysLeft === 0 ? "today" : `in ${opts.daysLeft} day${opts.daysLeft === 1 ? "" : "s"}`}`,
    message: `${name}${brand}: usage rights end ${opts.endLabel}. After that, stop reusing their content (organic or ads) unless the rights are extended.`,
  }))
}

export function notifyUsageRightsRemoved(
  brandId: string,
  brandInfluencerId: string,
  opts: { filesTrashed: number; driveConnected: boolean; excludeUserId?: string }
): Promise<void> {
  return notifyBrandTeam(brandId, brandInfluencerId, "usage_rights_removed", (name, brand) => ({
    title: `Usage rights removed for ${name}: stop any ads`,
    message:
      `${name}${brand} no longer gives usage rights. Stop any ads or reposts using their content. ` +
      (opts.filesTrashed > 0
        ? `${opts.filesTrashed} file${opts.filesTrashed === 1 ? "" : "s"} Instroom saved to Google Drive ${opts.filesTrashed === 1 ? "was" : "were"} moved to the Drive trash (restorable for 30 days).`
        : opts.driveConnected
          ? "Instroom had no saved files for this creator in Google Drive."
          : "Google Drive isn't connected, so check for saved copies by hand."),
  }), opts.excludeUserId)
}

export function notifyAdCodeExpiring(
  brandId: string,
  brandInfluencerId: string,
  opts: { platform: string; expiresLabel: string; daysLeft: number }
): Promise<void> {
  const kind = opts.platform === "tiktok" ? "Spark Ads code" : "partnership ad code"
  return notifyBrandTeam(brandId, brandInfluencerId, "ad_code_expiring", (name, brand) => ({
    title: `${name}'s ${kind} expires ${opts.daysLeft === 0 ? "today" : `in ${opts.daysLeft} day${opts.daysLeft === 1 ? "" : "s"}`}`,
    message: `${name}${brand}: the ${kind} expires ${opts.expiresLabel}. Ask the creator for a new code before the ad stops running.`,
  }))
}

export function notifyContentApproved(
  brandId: string,
  brandInfluencerId: string,
  opts: { what: string; approverName?: string | null; excludeUserId?: string }
): Promise<void> {
  return notifyBrandTeam(brandId, brandInfluencerId, "content_approved", (name, brand) => ({
    title: `${opts.what.charAt(0).toUpperCase()}${opts.what.slice(1)} approved for ${name}`,
    message: `${name}${brand}: ${opts.what} approved${opts.approverName ? ` by ${opts.approverName}` : ""}.`,
  }), opts.excludeUserId)
}
