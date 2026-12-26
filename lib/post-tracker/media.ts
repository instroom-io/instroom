import "server-only"

// ─── Archive of detected post media ──────────────────────────────────────────
// Instagram media URLs are signed CDN links that stop resolving within days, so
// a detected post's video / carousel slides / image are copied into Cloudinary
// — the same account lib/avatar-storage.mjs and the upload routes use — and the
// permanent URLs are stored on DetectedPost.media.
//
// The source URL is handed to Cloudinary rather than downloaded here: Cloudinary
// fetches it server-side, so a large reel never streams through this function
// (and its time limit). Each item has a deterministic public_id, so re-archiving
// the same post overwrites instead of accumulating copies.
//
// Archiving is best-effort. A failure is logged and reported to the caller but
// never undoes the detection itself — the post is still recorded and the card
// still moves.
//
// When the brand has connected its own Google Drive (Settings → Integrations)
// and the post's usage rights are Granted (useDrive), every video and photo is
// saved there instead, in "<brand's folder>/@<handle>/" (file names start with
// instagram_ / tiktok_). Anything the Drive upload fails for still goes to Cloudinary.

import { v2 as cloudinary } from "cloudinary"
import type { InstagramPostMedia } from "@/lib/scrapecreators"
import { ensureFolder, fetchRetrying, getDriveConnection, uploadToDrive, type DriveConnection } from "@/lib/google-drive"

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
})

const LOG = "[post-media]"

/** Cloudinary's remote fetch of a reel can be slow; don't hang a pass on one. */
const UPLOAD_TIMEOUT_MS = 120_000

/** url is a Cloudinary URL, or the Drive "view" link when driveFileId is set. */
export type ArchivedMedia = { url: string; type: "video" | "image"; driveFileId?: string }[]

export function isMediaArchiveConfigured(): boolean {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET
  )
}

/** Cloudinary public ids: letters, digits, _ and - only. */
function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 80) || "unknown"
}

/** TikTok's video CDN refuses requests without a TikTok referer (as in the n8n flow). */
const TIKTOK_DOWNLOAD_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Referer: "https://www.tiktok.com/",
  Accept: "video/mp4,video/*;q=0.9,*/*;q=0.8",
}
const MAX_VIDEO_BYTES = 100_000_000

/** Save one downloaded video or photo to the brand's Drive. Null when not connected or the upload failed. */
async function toDrive(
  drive: DriveConnection | null,
  handle: string,
  fileName: string,
  kind: "video" | "image",
  body: Buffer
): Promise<ArchivedMedia[number] | null> {
  if (!drive) return null
  try {
    const folderId = await ensureFolder(drive.accessToken, `@${handle.replace(/^@/, "")}`, drive.folderId)
    const file = await uploadToDrive({ accessToken: drive.accessToken, folderId, name: fileName, mimeType: kind === "video" ? "video/mp4" : "image/jpeg", body })
    console.log(`${LOG} ${fileName}: saved to Google Drive (${Math.round(body.length / 1024)} KB)`)
    return { url: file.webViewLink, type: kind, driveFileId: file.id }
  } catch (err) {
    console.warn(`${LOG} ${fileName}: Google Drive upload failed, falling back to Cloudinary — ${(err as Error).message}`, (err as Error).cause ?? "")
    return null
  }
}

/** Download a file's bytes (Drive can't fetch a URL itself the way Cloudinary does). */
async function downloadMedia(url: string, headers: Record<string, string>): Promise<Buffer | null> {
  const res = await fetchRetrying(url, { headers, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) })
  if (!res.ok) return null
  const buffer = Buffer.from(await res.arrayBuffer())
  return buffer.length && buffer.length <= MAX_VIDEO_BYTES ? buffer : null
}

/** Upload bytes to Cloudinary under the post-tracker folder. Same public_id = overwrite. */
export async function uploadBufferToCloudinary(params: {
  brandId: string
  handle: string
  publicId: string
  kind: "video" | "image"
  body: Buffer
}): Promise<string | null> {
  const uploaded = await new Promise<{ secure_url?: string } | undefined>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: `post-tracker/${safeSegment(params.brandId)}/${safeSegment(params.handle)}`,
        public_id: safeSegment(params.publicId),
        overwrite: true,
        resource_type: params.kind,
        timeout: UPLOAD_TIMEOUT_MS,
      },
      (err, result) => (err ? reject(err) : resolve(result))
    )
    stream.end(params.body)
  })
  return uploaded?.secure_url ?? null
}

/**
 * Archive one TikTok video.
 *
 * Unlike Instagram, the URL can't be handed to Cloudinary: its remote fetch
 * sends no TikTok referer and is refused. So the video is downloaded here with
 * the headers the n8n flow used, trying each candidate URL in turn, and the
 * bytes are streamed to Cloudinary.
 */
export async function archiveTikTokVideo(params: {
  brandId: string
  handle: string
  videoId: string
  urls: string[]
  /** Usage rights are Granted — save to the brand's Drive (when connected). */
  useDrive: boolean
}): Promise<{ stored: ArchivedMedia; failed: number } | null> {
  const drive = params.useDrive ? await getDriveConnection(params.brandId) : null
  const cloudinaryOn = isMediaArchiveConfigured()
  if (!drive && !cloudinaryOn) {
    console.warn(`${LOG} no Drive or Cloudinary — TikTok video ${params.videoId} not archived`)
    return null
  }

  for (const url of params.urls) {
    try {
      const buffer = await downloadMedia(url, TIKTOK_DOWNLOAD_HEADERS)
      if (!buffer) continue

      const inDrive = await toDrive(drive, params.handle, `tiktok_${safeSegment(params.videoId)}.mp4`, "video", buffer)
      if (inDrive) return { stored: [inDrive], failed: 0 }
      if (!cloudinaryOn) break

      const cloudUrl = await uploadBufferToCloudinary({ brandId: params.brandId, handle: params.handle, publicId: `${params.videoId}_1`, kind: "video", body: buffer })
      if (cloudUrl) {
        console.log(`${LOG} TikTok ${params.videoId}: archived (${Math.round(buffer.length / 1024)} KB)`)
        return { stored: [{ url: cloudUrl, type: "video" }], failed: 0 }
      }
    } catch (err) {
      console.warn(`${LOG} TikTok ${params.videoId}: candidate URL failed — ${(err as Error)?.message ?? err}`)
    }
  }

  console.error(`${LOG} TikTok ${params.videoId}: no candidate URL could be archived`)
  return { stored: [], failed: 1 }
}

/**
 * Copy every item of one post into the brand's Drive (or Cloudinary), in slide order.
 *
 * Returns the stored items (possibly fewer than requested when some failed),
 * or null when archiving is not configured at all.
 */
export async function archivePostMedia(params: {
  brandId: string
  handle: string
  shortcode: string
  media: InstagramPostMedia
  /** Usage rights are Granted — save to the brand's Drive (when connected). */
  useDrive: boolean
}): Promise<{ stored: ArchivedMedia; failed: number } | null> {
  const drive = params.useDrive && params.media.items.length ? await getDriveConnection(params.brandId) : null
  const cloudinaryOn = isMediaArchiveConfigured()
  if (!drive && !cloudinaryOn) {
    console.warn(`${LOG} no Drive or Cloudinary — media for ${params.shortcode} not archived`)
    return null
  }

  const folder = `post-tracker/${safeSegment(params.brandId)}/${safeSegment(params.handle)}`
  const stored: ArchivedMedia = []
  let failed = 0

  // Sequential: a carousel is at most 20 slides, and parallel remote fetches
  // against one signed CDN host invite throttling.
  for (const [index, item] of params.media.items.entries()) {
    try {
      if (drive) {
        const buffer = await downloadMedia(item.url, { "User-Agent": TIKTOK_DOWNLOAD_HEADERS["User-Agent"] }).catch(() => null)
        const inDrive = buffer
          ? await toDrive(drive, params.handle, `instagram_${safeSegment(params.shortcode)}_${index + 1}.${item.kind === "video" ? "mp4" : "jpg"}`, item.kind, buffer)
          : null
        if (inDrive) {
          stored.push(inDrive)
          continue
        }
      }
      if (!cloudinaryOn) {
        failed++
        continue
      }
      const uploaded = await cloudinary.uploader.upload(item.url, {
        folder,
        public_id: `${safeSegment(params.shortcode)}_${index + 1}`,
        overwrite: true,
        resource_type: item.kind === "video" ? "video" : "image",
        timeout: UPLOAD_TIMEOUT_MS,
      })
      if (uploaded?.secure_url) {
        stored.push({ url: uploaded.secure_url, type: item.kind })
      } else {
        failed++
      }
    } catch (err) {
      failed++
      const message = (err as { message?: string; error?: { message?: string } })?.message
        ?? (err as { error?: { message?: string } })?.error?.message
        ?? "unknown error"
      console.error(`${LOG} could not archive ${params.shortcode} item ${index + 1}: ${message}`)
    }
  }

  console.log(`${LOG} ${params.shortcode}: archived ${stored.length}/${params.media.items.length} item(s)`)
  return { stored, failed }
}
