import "server-only"

// ─── Google Drive storage for Post Tracker media ─────────────────────────────
// A brand owner connects their own Google Drive (Settings → Integrations), and
// detected post videos are saved there instead of our Cloudinary account.
// Stored on IntegrationConnection (integration_key "gdrive"):
//   connected_as = Google email
//   config       = { refreshTokenEncrypted, folderId }
// Scope is drive.file: the app only sees files and folders it created itself,
// never the rest of the brand's Drive.

import { prisma } from "@/lib/prisma"
import { decrypt } from "@/lib/crypto"

export const GDRIVE_KEY = "gdrive"
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"
export const DRIVE_REDIRECT_PATH = "/api/drive/callback"

const API = "https://www.googleapis.com/drive/v3"
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3"
const FOLDER_MIME = "application/vnd.google-apps.folder"
/** List params so a folder picked in a shared drive works like one in My Drive. */
const ALL_DRIVES_LIST = { supportsAllDrives: "true", includeItemsFromAllDrives: "true" }
const LOG = "[google-drive]"

export type DriveConnection = { accessToken: string; folderId: string }

export class DriveAuthError extends Error {}

/** fetch, retried when the connection itself drops ("fetch failed"), never on an HTTP error or a timeout. */
export async function fetchRetrying(url: string, init?: RequestInit, attempts = 3): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, init)
    } catch (err) {
      const name = (err as Error)?.name
      if (attempt >= attempts || name === "AbortError" || name === "TimeoutError") throw err
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt))
    }
  }
}

/** Exchange a refresh token for a fresh access token. Throws DriveAuthError when Google revoked it. */
export async function refreshDriveToken(refreshToken: string): Promise<string> {
  const res = await fetchRetrying("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  })
  const data = await res.json().catch(() => ({}))
  if (res.ok && data.access_token) return data.access_token as string
  if (data.error === "invalid_grant") throw new DriveAuthError("Google Drive access was revoked")
  throw new Error(`Drive token refresh failed (${res.status})`)
}

/**
 * The brand's Drive, ready to upload to, or null when it isn't connected.
 * shortcut: refreshes the access token on every call (one extra request per
 * archived post); cache it in config if passes start archiving many posts.
 */
export async function getDriveConnection(brandId: string): Promise<DriveConnection | null> {
  const row = await prisma.integrationConnection.findUnique({
    where: { brand_id_integration_key: { brand_id: brandId, integration_key: GDRIVE_KEY } },
    select: { connected: true, config: true },
  })
  const config = (row?.config as Record<string, unknown> | null) ?? {}
  if (!row?.connected || typeof config.refreshTokenEncrypted !== "string" || typeof config.folderId !== "string") {
    return null
  }

  try {
    let refreshToken: string
    try {
      refreshToken = decrypt(config.refreshTokenEncrypted)
    } catch {
      // Saved by an environment with another ENCRYPTION_KEY (localhost vs Vercel sharing one DB).
      throw new DriveAuthError("saved token can't be decrypted here")
    }
    const accessToken = await refreshDriveToken(refreshToken)
    return { accessToken, folderId: config.folderId }
  } catch (err) {
    if (err instanceof DriveAuthError) {
      // Revoked at Google or unreadable here: show the brand as disconnected so the
      // owner sees "Connect" again. Media falls back to Cloudinary meanwhile.
      await prisma.integrationConnection.update({
        where: { brand_id_integration_key: { brand_id: brandId, integration_key: GDRIVE_KEY } },
        data: { connected: false, config: { disconnectedAt: new Date().toISOString(), error: "access_revoked" } },
      })
      console.warn(`${LOG} brand ${brandId}: ${err.message}, marked disconnected`)
    } else {
      console.warn(`${LOG} brand ${brandId}: ${(err as Error).message}`)
    }
    return null
  }
}

async function driveJson<T>(accessToken: string, url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetchRetrying(url, {
    ...init,
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", ...init.headers },
  })
  if (!res.ok) throw new Error(`Drive ${init.method ?? "GET"} failed (${res.status}): ${(await res.text()).slice(0, 200)}`)
  return res.json() as Promise<T>
}

/** Find a folder this app created under parentId (or at the Drive root), or create it. */
export async function ensureFolder(accessToken: string, name: string, parentId?: string): Promise<string> {
  const escaped = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'")
  const q = [`name = '${escaped}'`, `mimeType = '${FOLDER_MIME}'`, "trashed = false", parentId ? `'${parentId}' in parents` : null]
    .filter(Boolean)
    .join(" and ")
  const found = await driveJson<{ files: { id: string }[] }>(
    accessToken,
    `${API}/files?${new URLSearchParams({ q, fields: "files(id)", pageSize: "1", ...ALL_DRIVES_LIST })}`
  )
  if (found.files[0]) return found.files[0].id

  const created = await driveJson<{ id: string }>(accessToken, `${API}/files?fields=id&supportsAllDrives=true`, {
    method: "POST",
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, ...(parentId ? { parents: [parentId] } : {}) }),
  })
  return created.id
}

/**
 * Upload one file (resumable upload, so large reels are fine) and make it
 * viewable by anyone with the link, so brand members who don't own the Drive
 * can open it. The posts are already public on Instagram/TikTok.
 * Re-uploading the same name into the same folder replaces the old file.
 */
export async function uploadToDrive(params: {
  accessToken: string
  folderId: string
  name: string
  mimeType: string
  body: Buffer
}): Promise<{ id: string; webViewLink: string }> {
  const { accessToken, folderId, name, mimeType, body } = params

  const escaped = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'")
  const existing = await driveJson<{ files: { id: string }[] }>(
    accessToken,
    `${API}/files?${new URLSearchParams({ q: `name = '${escaped}' and '${folderId}' in parents and trashed = false`, fields: "files(id)", ...ALL_DRIVES_LIST })}`
  )

  // Existing file → PATCH new content into it; otherwise POST a new one.
  const target = existing.files[0]?.id
  const init = await fetchRetrying(
    `${UPLOAD_API}/files${target ? `/${target}` : ""}?uploadType=resumable&fields=id,webViewLink&supportsAllDrives=true`,
    {
      method: target ? "PATCH" : "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": mimeType,
        "X-Upload-Content-Length": String(body.length),
      },
      body: JSON.stringify(target ? {} : { name, parents: [folderId] }),
    }
  )
  const sessionUrl = init.headers.get("location")
  if (!init.ok || !sessionUrl) throw new Error(`Drive upload start failed (${init.status})`)

  const put = await fetchRetrying(sessionUrl, {
    method: "PUT",
    headers: { "Content-Type": mimeType, "Content-Length": String(body.length) },
    body: new Uint8Array(body),
  })
  if (!put.ok) throw new Error(`Drive upload failed (${put.status}): ${(await put.text()).slice(0, 200)}`)
  const file = (await put.json()) as { id: string; webViewLink: string }

  await driveJson(accessToken, `${API}/files/${file.id}/permissions?supportsAllDrives=true`, {
    method: "POST",
    body: JSON.stringify({ role: "reader", type: "anyone" }),
  })
  return file
}

/** Bytes of a file this app uploaded, or null when it's gone (deleted or trashed by hand). */
export async function downloadDriveFile(accessToken: string, fileId: string): Promise<Buffer | null> {
  const res = await fetchRetrying(`${API}/files/${fileId}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Drive download failed (${res.status})`)
  return Buffer.from(await res.arrayBuffer())
}

/**
 * Move a file to the Drive's trash (not a permanent delete: the brand can still
 * restore it for 30 days). A file already gone counts as done.
 */
export async function trashDriveFile(accessToken: string, fileId: string): Promise<void> {
  const res = await fetchRetrying(`${API}/files/${fileId}?supportsAllDrives=true`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ trashed: true }),
  })
  if (!res.ok && res.status !== 404) throw new Error(`Drive trash failed (${res.status}): ${(await res.text()).slice(0, 200)}`)
}

/** A folder the app can reach (created by it, or picked in Google Picker); null otherwise. */
export async function getDriveFolder(accessToken: string, folderId: string): Promise<{ id: string; name: string } | null> {
  const res = await fetchRetrying(`${API}/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType,trashed&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!res.ok) return null
  const file = (await res.json()) as { id: string; name: string; mimeType: string; trashed?: boolean }
  return file.mimeType === FOLDER_MIME && !file.trashed ? { id: file.id, name: file.name } : null
}

/**
 * Open a resumable upload session in folderId and return its session URL.
 * The browser then sends the bytes straight to Google (no Vercel body limit),
 * so `origin` must be the page's origin: Google only answers that origin's
 * CORS requests on the session. The session URL itself carries the right to
 * upload this one file; it never exposes the brand's token.
 */
export async function startResumableUpload(params: {
  accessToken: string
  folderId: string
  name: string
  mimeType: string
  size: number
  origin: string
}): Promise<string> {
  const { accessToken, folderId, name, mimeType, size, origin } = params
  const res = await fetchRetrying(`${UPLOAD_API}/files?uploadType=resumable&fields=id,name,size,mimeType,webViewLink,parents&supportsAllDrives=true`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": mimeType,
      "X-Upload-Content-Length": String(size),
      Origin: origin,
    },
    body: JSON.stringify({ name, parents: [folderId] }),
  })
  const sessionUrl = res.headers.get("location")
  if (!res.ok || !sessionUrl) throw new Error(`Drive upload start failed (${res.status}): ${(await res.text()).slice(0, 200)}`)
  return sessionUrl
}

export type DriveFileMeta = { id: string; name: string; size: number; mimeType: string; webViewLink: string; parents: string[]; trashed: boolean }

/** A file's details, or null when the app can't see it (not created by it, or gone). */
export async function getDriveFileMeta(accessToken: string, fileId: string): Promise<DriveFileMeta | null> {
  const res = await fetchRetrying(
    `${API}/files/${encodeURIComponent(fileId)}?fields=id,name,size,mimeType,webViewLink,parents,trashed&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  )
  if (!res.ok) return null
  const f = (await res.json()) as { id: string; name: string; size?: string; mimeType: string; webViewLink: string; parents?: string[]; trashed?: boolean }
  return { id: f.id, name: f.name, size: Number(f.size ?? 0), mimeType: f.mimeType, webViewLink: f.webViewLink, parents: f.parents ?? [], trashed: !!f.trashed }
}

/** Anyone with the link can view (brand members who don't own the Drive), same as saved posts. */
export async function shareWithLink(accessToken: string, fileId: string): Promise<void> {
  await driveJson(accessToken, `${API}/files/${fileId}/permissions?supportsAllDrives=true`, {
    method: "POST",
    body: JSON.stringify({ role: "reader", type: "anyone" }),
  })
}
