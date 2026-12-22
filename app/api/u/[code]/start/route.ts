import { NextRequest, NextResponse } from "next/server"
import { MAX_UPLOAD_BYTES, MAX_UPLOADS_PER_LINK } from "@/lib/content-received"
import { startResumableUpload } from "@/lib/google-drive"
import { creatorFolder, getDriveConnection, resolveUploadCode } from "@/lib/ugc-upload"

// POST /api/u/<code>/start  { name, size, mimeType }
// Public (the creator has no account): the signed code is the permission.
// Opens a Drive resumable session in the creator's folder and returns its URL;
// the browser uploads the bytes there directly.
export async function POST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const ctx = await resolveUploadCode(code)
  if (!ctx) return NextResponse.json({ error: "This upload link doesn't work any more. Ask the brand for a new one." }, { status: 404 })
  if (!ctx.isUgc) return NextResponse.json({ error: "Uploads are only open for UGC collaborations." }, { status: 403 })
  if (ctx.received.length >= MAX_UPLOADS_PER_LINK) {
    return NextResponse.json({ error: "This link has reached its upload limit. Ask the brand for help." }, { status: 429 })
  }

  const body = await req.json().catch(() => ({}))
  const rawName = typeof body.name === "string" ? body.name : ""
  const name = rawName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim().slice(0, 180)
  const size = Number(body.size)
  const mimeType = typeof body.mimeType === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(body.mimeType) ? body.mimeType : "application/octet-stream"
  if (!name) return NextResponse.json({ error: "The file needs a name." }, { status: 400 })
  if (!Number.isFinite(size) || size <= 0) return NextResponse.json({ error: "This file is empty." }, { status: 400 })
  if (size > MAX_UPLOAD_BYTES) return NextResponse.json({ error: "Files can be up to 10 GB each." }, { status: 413 })

  const conn = await getDriveConnection(ctx.brandId)
  if (!conn) {
    return NextResponse.json({ error: "Uploads aren't open yet: the brand hasn't connected its Google Drive. Please contact them." }, { status: 503 })
  }

  try {
    const folderId = await creatorFolder(ctx, conn)
    const origin = new URL(req.url).origin
    const day = new Date().toISOString().slice(0, 10)
    const sessionUrl = await startResumableUpload({
      accessToken: conn.accessToken, folderId, name: `${day} ${name}`, mimeType, size, origin,
    })
    return NextResponse.json({ sessionUrl })
  } catch (err) {
    console.error("[ugc-upload] start:", err instanceof Error ? err.message : err)
    return NextResponse.json({ error: "Couldn't start the upload. Please try again." }, { status: 502 })
  }
}
