import "server-only"

// ─── Raw Files: granted posts in the brand's Google Drive ────────────────────
// A deliverable whose usage rights are Granted keeps its post's video/photos in
// the brand's Drive, and its Raw Files field (deliverable.driveLink) links to
// them. Posts without Granted rights stay in Cloudinary only (media.ts).
//
// Runs after every detection pass and after a card is saved, so a post detected
// while rights were still Pending is copied to Drive once they're set to
// Granted. Media already in Drive is only linked. Otherwise the Cloudinary copy
// is downloaded (free); a post with no Cloudinary copy is fetched again from
// Scrape Creators (1 credit), since the original CDN links will have expired.
//
// Only posts detection imported (DetectedPost rows) are copied; a link typed in
// by hand has no stored media to copy. A Raw Files value someone typed is never
// overwritten.
//
// The reverse: when rights are changed to Not granted (the creator changed their
// mind), removeRevokedPostsFromDrive moves the post's files to the Drive's trash
// (restorable there for 30 days), keeps a private Cloudinary copy like any other
// non-granted post, and clears the Raw Files link it had filled.

import { prisma, withUtf8mb4 } from "@/lib/prisma"
import { getDeliverables, deliverablePostUrl, effectiveUsageRights } from "@/lib/deliverables"
import { fetchInstagramPostDetails, fetchTikTokVideo, normaliseHandle, parsePostUrl, type InstagramPostMedia } from "@/lib/scrapecreators"
import { downloadDriveFile, getDriveConnection, trashDriveFile } from "@/lib/google-drive"
import { archivePostMedia, archiveTikTokVideo, isMediaArchiveConfigured, uploadBufferToCloudinary, type ArchivedMedia } from "./media"
import { parseDetails, postKey } from "./apply"
import { consumeApiQuota, settleApiQuota, ESTIMATED_UNITS } from "./quota"

const LOG = "[raw-files]"

/** The link Raw Files shows for a post: its first file in Drive, else "". */
export function driveLinkOf(media: unknown): string {
  const list = Array.isArray(media) ? (media as ArchivedMedia) : []
  return list.find((m) => m?.driveFileId)?.url ?? ""
}

type DetectedRow = { id: string; platform: string; post_url: string; author: string | null; external_id: string | null; media: unknown }

/** Copy one detected post's media into Drive. Returns its Drive link, or "" when it couldn't. */
async function copyToDrive(brandId: string, handle: string, row: DetectedRow): Promise<string> {
  const stored = Array.isArray(row.media) ? (row.media as ArchivedMedia) : []
  const cloudinaryCopy = stored.length > 0 && stored.every((m) => m.url.includes("res.cloudinary.com"))

  /** One Scrape Creators request, within the brand's daily unit limit. */
  const refetch = async <T,>(units: number, call: () => Promise<{ ok: true; data: T; apiCalls: number; units?: number } | { ok: false; error: string; apiCalls: number; units?: number }>) => {
    if (!(await consumeApiQuota(brandId, units))) {
      console.warn(`${LOG} ${row.post_url}: daily API unit limit reached — not copied to Drive`)
      return null
    }
    const res = await call()
    await settleApiQuota(brandId, units, res)
    if (!res.ok) console.warn(`${LOG} ${row.post_url}: refetch failed — ${res.error}`)
    return res.ok ? res.data : null
  }

  let archived: { stored: ArchivedMedia; failed: number } | null = null
  if (row.platform === "tiktok") {
    const urls = cloudinaryCopy
      ? stored.map((m) => m.url)
      : (await refetch(ESTIMATED_UNITS.tiktokPostInfo, () => fetchTikTokVideo(row.post_url)))?.videoUrls ?? []
    if (urls.length) {
      archived = await archiveTikTokVideo({ brandId, handle, videoId: row.external_id ?? row.id, urls, useDrive: true })
    }
  } else {
    const parsed = parsePostUrl(row.post_url)
    if (parsed?.platform !== "instagram") return ""
    const media: InstagramPostMedia | null = cloudinaryCopy
      ? { type: stored.length > 1 ? "carousel" : stored[0].type, items: stored.map((m) => ({ url: m.url, kind: m.type })) }
      : (await refetch(ESTIMATED_UNITS.instagramPostDetails, () => fetchInstagramPostDetails(parsed.code)))?.media ?? null
    if (media?.items.length) {
      archived = await archivePostMedia({ brandId, handle, shortcode: parsed.code, media, useDrive: true })
    }
  }

  const link = driveLinkOf(archived?.stored)
  if (link) await prisma.detectedPost.update({ where: { id: row.id }, data: { media: archived!.stored } })
  return link
}

/**
 * Copy this influencer's granted, detected posts to the brand's Drive and fill
 * each deliverable's empty Raw Files with the link. Best-effort: a failure is
 * logged and retried on the next pass or save. Returns how many Raw Files were filled.
 */
export async function saveGrantedPostsToDrive(brandInfluencerId: string, brandId: string): Promise<number> {
  try {
    if (!(await getDriveConnection(brandId))) return 0

    const read = () =>
      prisma.brandInfluencer.findFirst({
        where: { id: brandInfluencerId, brand_id: brandId },
        select: { product_details: true, post_url: true, updated_at: true },
      })
    const card = await read()
    const details = parseDetails(card?.product_details)
    if (!card || !details) return 0

    const rights = typeof details.usageRights === "string" ? details.usageRights : ""
    const deliverables = getDeliverables(details.paidCollab)
    // Post keys whose Raw Files is empty and whose rights are Granted.
    const wanted = new Set<string>()
    if (deliverables.length) {
      deliverables.forEach((d, i) => {
        const url = deliverablePostUrl(d, i, card.post_url)
        if (url && !(d.driveLink ?? "").trim() && effectiveUsageRights(d, rights) === "granted") wanted.add(postKey(url))
      })
    } else if (rights === "granted" && (card.post_url ?? "").trim() && !String(details.driveLink ?? "").trim()) {
      wanted.add(postKey(card.post_url))
    }
    if (!wanted.size) return 0

    const rows = await prisma.detectedPost.findMany({
      where: { brand_influencer_id: brandInfluencerId, brand_id: brandId },
      select: { id: true, platform: true, post_url: true, author: true, external_id: true, media: true },
    })
    const links = new Map<string, string>()
    for (const row of rows) {
      const key = postKey(row.post_url)
      if (!wanted.has(key)) continue
      const link = driveLinkOf(row.media) || (await copyToDrive(brandId, normaliseHandle(row.author) || "unknown", row))
      if (link) links.set(key, link)
    }
    if (!links.size) return 0

    // Uploads take a while — write onto a fresh read, and only if nobody saved
    // the card meanwhile (the next pass or save fills it then).
    const fresh = await read()
    const freshDetails = parseDetails(fresh?.product_details)
    if (!fresh || !freshDetails) return 0
    let filled = 0
    const list = getDeliverables(freshDetails.paidCollab)
    if (list.length) {
      const next = list.map((d, i) => {
        const link = links.get(postKey(deliverablePostUrl(d, i, fresh.post_url)))
        if (!link || (d.driveLink ?? "").trim()) return d
        filled++
        return { ...d, driveLink: link }
      })
      freshDetails.paidCollab = { ...(freshDetails.paidCollab as Record<string, unknown>), deliverables: next }
    } else {
      const link = links.get(postKey(fresh.post_url))
      if (link && !String(freshDetails.driveLink ?? "").trim()) {
        freshDetails.driveLink = link
        filled++
      }
    }
    if (!filled) return 0
    const res = await withUtf8mb4((tx) =>
      tx.brandInfluencer.updateMany({
        where: { id: brandInfluencerId, brand_id: brandId, updated_at: fresh.updated_at },
        data: { product_details: JSON.stringify(freshDetails) },
      })
    )
    if (res.count === 0) return 0
    console.log(`${LOG} ${brandInfluencerId}: Raw Files filled for ${filled} deliverable(s)`)
    return filled
  } catch (err) {
    console.error(`${LOG} ${brandInfluencerId}: ${(err as Error)?.message ?? err}`)
    return 0
  }
}

/**
 * Take this influencer's Not granted posts out of the brand's Drive: each file
 * is copied to Cloudinary (when configured), moved to the Drive's trash, and the
 * Raw Files link pointing at it is cleared. Best-effort, like saveGrantedPostsToDrive;
 * a file that couldn't be trashed stays listed and is retried on the next save.
 * Returns how many files were removed from Drive.
 */
export async function removeRevokedPostsFromDrive(brandInfluencerId: string, brandId: string): Promise<number> {
  try {
    const read = () =>
      prisma.brandInfluencer.findFirst({
        where: { id: brandInfluencerId, brand_id: brandId },
        select: { product_details: true, post_url: true, updated_at: true },
      })
    const card = await read()
    const details = parseDetails(card?.product_details)
    if (!card || !details) return 0

    const rights = typeof details.usageRights === "string" ? details.usageRights : ""
    const deliverables = getDeliverables(details.paidCollab)
    const revoked = new Set<string>()
    if (deliverables.length) {
      deliverables.forEach((d, i) => {
        const url = deliverablePostUrl(d, i, card.post_url)
        if (url && effectiveUsageRights(d, rights) === "not_granted") revoked.add(postKey(url))
      })
    } else if (rights === "not_granted" && (card.post_url ?? "").trim()) {
      revoked.add(postKey(card.post_url))
    }
    if (!revoked.size) return 0

    const rows = (
      await prisma.detectedPost.findMany({
        where: { brand_influencer_id: brandInfluencerId, brand_id: brandId },
        select: { id: true, platform: true, post_url: true, author: true, external_id: true, media: true },
      })
    ).filter((r) => revoked.has(postKey(r.post_url)) && driveLinkOf(r.media))
    if (!rows.length) return 0

    const drive = await getDriveConnection(brandId)
    if (!drive) {
      console.warn(`${LOG} ${brandInfluencerId}: Drive not connected — ${rows.length} revoked post(s) can't be removed from it`)
      return 0
    }

    const removedLinks = new Set<string>()
    for (const row of rows) {
      const parsed = parsePostUrl(row.post_url)
      const code = parsed?.platform === "instagram" ? parsed.code : (row.external_id ?? row.id)
      const handle = normaliseHandle(row.author) || "unknown"
      const next: ArchivedMedia = []
      for (const [i, item] of (row.media as ArchivedMedia).entries()) {
        if (!item.driveFileId) {
          next.push(item)
          continue
        }
        // Keep a private copy, as for any post without granted rights. A failed
        // copy doesn't stop the removal the creator asked for.
        if (isMediaArchiveConfigured()) {
          try {
            const body = await downloadDriveFile(drive.accessToken, item.driveFileId)
            const url = body ? await uploadBufferToCloudinary({ brandId, handle, publicId: `${code}_${i + 1}`, kind: item.type, body }) : null
            if (url) next.push({ url, type: item.type })
          } catch (err) {
            console.warn(`${LOG} ${row.post_url} item ${i + 1}: Cloudinary copy failed — ${(err as Error).message}`)
          }
        }
        try {
          await trashDriveFile(drive.accessToken, item.driveFileId)
          removedLinks.add(item.url)
        } catch (err) {
          console.warn(`${LOG} ${row.post_url} item ${i + 1}: could not remove from Drive — ${(err as Error).message}`)
          next.push(item)
        }
      }
      await prisma.detectedPost.update({ where: { id: row.id }, data: { media: next } })
      console.log(`${LOG} ${row.post_url}: rights not granted — removed from Google Drive`)
    }
    if (!removedLinks.size) return 0

    // Clear the Raw Files links that pointed at the removed files.
    const fresh = await read()
    const freshDetails = parseDetails(fresh?.product_details)
    if (fresh && freshDetails) {
      let cleared = 0
      const list = getDeliverables(freshDetails.paidCollab)
      if (list.length) {
        const nextList = list.map((d) => {
          if (!removedLinks.has((d.driveLink ?? "").trim())) return d
          cleared++
          const { driveLink: _removed, ...rest } = d
          return rest
        })
        freshDetails.paidCollab = { ...(freshDetails.paidCollab as Record<string, unknown>), deliverables: nextList }
      } else if (removedLinks.has(String(freshDetails.driveLink ?? "").trim())) {
        delete freshDetails.driveLink
        cleared++
      }
      if (cleared) {
        await withUtf8mb4((tx) =>
          tx.brandInfluencer.updateMany({
            where: { id: brandInfluencerId, brand_id: brandId, updated_at: fresh.updated_at },
            data: { product_details: JSON.stringify(freshDetails) },
          })
        )
      }
    }
    return removedLinks.size
  } catch (err) {
    console.error(`${LOG} ${brandInfluencerId}: ${(err as Error)?.message ?? err}`)
    return 0
  }
}
