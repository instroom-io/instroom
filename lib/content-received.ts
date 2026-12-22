// ─── UGC content received (INS-049) ──────────────────────────────────────────
// Files a UGC creator uploads through their private link (instroom.io/u/<code>),
// or the team adds by hand, kept on BrandInfluencer.product_details.contentReceived.
// Client-safe: no server imports.

export type ReceivedItem = {
  /** Drive file id for an upload; a random id for a link added by hand. */
  id: string
  kind: "file" | "link"
  name: string
  url: string
  size: number | null
  mimeType: string | null
  at: string
  /** "creator" for the upload link; otherwise the team member's name. */
  by: string
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024 * 1024 // 10 GB per file
export const MAX_UPLOADS_PER_LINK = 200
/** Chunks must be multiples of 256 KiB for Drive resumable uploads. */
export const UPLOAD_CHUNK_BYTES = 32 * 256 * 1024 // 8 MiB

export function readReceived(details: Record<string, unknown> | null | undefined): ReceivedItem[] {
  const list = details?.contentReceived
  if (!Array.isArray(list)) return []
  return list.filter(
    (x): x is ReceivedItem =>
      !!x && typeof x === "object" && typeof (x as ReceivedItem).id === "string" && typeof (x as ReceivedItem).url === "string"
  )
}

export function formatBytes(n: number | null | undefined): string {
  if (!n || n <= 0) return ""
  const units = ["B", "KB", "MB", "GB"]
  let v = n
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}
