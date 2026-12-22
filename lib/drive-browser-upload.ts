// ─── Browser → Google Drive resumable upload (INS-049) ───────────────────────
// Sends one file to a Drive resumable session (opened by our server) in 8 MiB
// pieces, so a 4 GB video works on a phone and a dropped connection resumes
// where it stopped instead of starting over. Client-only.

import { UPLOAD_CHUNK_BYTES } from "@/lib/content-received"

export class UploadError extends Error {}

/** Bytes Google already has (from a 308's Range header), or null when unknown. */
function receivedFrom(res: Response): number | null {
  const range = res.headers.get("range")
  const m = range && /bytes=0-(\d+)/.exec(range)
  return m ? Number(m[1]) + 1 : null
}

async function askOffset(sessionUrl: string, size: number): Promise<number | "done" | null> {
  try {
    const res = await fetch(sessionUrl, { method: "PUT", headers: { "Content-Range": `bytes */${size}` } })
    if (res.status === 200 || res.status === 201) return "done"
    if (res.status === 308) return receivedFrom(res) ?? 0
  } catch {
    /* still offline */
  }
  return null
}

/**
 * Upload `file` to `sessionUrl`; resolves with the Drive file id.
 * onProgress gets 0..1. Retries a failed piece up to 5 times with a pause.
 */
export async function uploadToSession(
  file: File,
  sessionUrl: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal
): Promise<string> {
  const size = file.size
  let offset = 0
  let failures = 0

  while (true) {
    if (signal?.aborted) throw new UploadError("Upload cancelled")
    const end = Math.min(offset + UPLOAD_CHUNK_BYTES, size)
    let res: Response | null = null
    try {
      res = await fetch(sessionUrl, {
        method: "PUT",
        headers: { "Content-Range": `bytes ${offset}-${end - 1}/${size}` },
        body: file.slice(offset, end),
        signal,
      })
    } catch (err) {
      if ((err as Error)?.name === "AbortError") throw new UploadError("Upload cancelled")
      res = null
    }

    if (res && (res.status === 200 || res.status === 201)) {
      onProgress(1)
      const data = (await res.json().catch(() => ({}))) as { id?: string }
      if (!data.id) throw new UploadError("Google didn't confirm the file")
      return data.id
    }
    if (res && res.status === 308) {
      offset = receivedFrom(res) ?? end
      failures = 0
      onProgress(offset / size)
      continue
    }
    if (res && res.status === 404) throw new UploadError("The upload expired. Please try this file again.")
    if (res && res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
      throw new UploadError(`Google refused the file (${res.status})`)
    }

    // Network drop or a 5xx / 408 / 429: wait, ask Google where it got to, resume.
    if (++failures > 5) throw new UploadError("The connection keeps dropping. Please try again.")
    await new Promise((r) => setTimeout(r, 1000 * 2 ** failures))
    const at = await askOffset(sessionUrl, size)
    if (at === "done") {
      // Finished on Google's side; the id comes back on the status check.
      const res2 = await fetch(sessionUrl, { method: "PUT", headers: { "Content-Range": `bytes */${size}` } })
      const data = (await res2.json().catch(() => ({}))) as { id?: string }
      if (data.id) { onProgress(1); return data.id }
      throw new UploadError("Google didn't confirm the file")
    }
    if (typeof at === "number") offset = at
  }
}
