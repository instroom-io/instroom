import "server-only"

// ─── Usage rights removed (INS-041) ──────────────────────────────────────────
// When rights go from Yes to No (for the whole deal, or for one post), the
// files Instroom saved to the brand's Google Drive for those posts move to the
// Drive trash (restorable there for 30 days), History records it, and the team
// is told to stop any ads using the content.

import { logActivity } from "@/lib/activity-log"
import { effectiveUsageRights, getDeliverables } from "@/lib/deliverables"
import { getDriveConnection } from "@/lib/google-drive"
import { notifyUsageRightsRemoved } from "./notify"
import { removeRevokedPostsFromDrive } from "./raw-files"

export const RIGHTS_REMOVED_ACTION = "influencer.usage_rights_removed"

/**
 * Did this save take rights away from anything? True when the deal went from
 * Yes to No, or a post's effective rights went from Yes to No.
 */
export function rightsWereRemoved(before: { usageRights?: unknown; paidCollab?: unknown }, after: { usageRights?: unknown; paidCollab?: unknown }): boolean {
  const prev = typeof before.usageRights === "string" ? before.usageRights : ""
  const next = typeof after.usageRights === "string" ? after.usageRights : ""
  if (prev === "granted" && next === "not_granted") return true
  const old = getDeliverables(before.paidCollab)
  return getDeliverables(after.paidCollab).some((d, i) => {
    const was = old.find((o) => o.id === d.id) ?? old[i]
    return !!was && effectiveUsageRights(was, prev) === "granted" && effectiveUsageRights(d, next) === "not_granted"
  })
}

/** Run after the save (it can take a while: each file keeps a private copy first). */
export async function handleRightsRemoved(params: { brandId: string; brandInfluencerId: string; userId: string; scope: "deal" | "post" }): Promise<void> {
  const { brandId, brandInfluencerId, userId, scope } = params
  const driveConnected = !!(await getDriveConnection(brandId))
  const filesTrashed = driveConnected ? await removeRevokedPostsFromDrive(brandInfluencerId, brandId) : 0
  await logActivity({
    brandId, userId, action: RIGHTS_REMOVED_ACTION,
    entityType: "brand_influencer", entityId: brandInfluencerId,
    details: { scope, filesTrashed, driveConnected },
  })
  await notifyUsageRightsRemoved(brandId, brandInfluencerId, { filesTrashed, driveConnected, excludeUserId: userId })
}
