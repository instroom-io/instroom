import { NextRequest, NextResponse } from "next/server"
import { getDriveFileMeta, shareWithLink } from "@/lib/google-drive"
import { creatorFolder, getDriveConnection, recordReceived, resolveUploadCode } from "@/lib/ugc-upload"

// POST /api/u/<code>/complete  { fileId }
// Called by the upload page once Google has the whole file. Checks the file
// really sits in this creator's folder, makes it viewable with the link (like
// saved posts) and records it under "Content received".
export async function POST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const ctx = await resolveUploadCode(code)
  if (!ctx) return NextResponse.json({ error: "This upload link doesn't work any more." }, { status: 404 })

  const body = await req.json().catch(() => ({}))
  const fileId = typeof body.fileId === "string" ? body.fileId.trim() : ""
  if (!fileId || fileId.length > 200) return NextResponse.json({ error: "fileId is required" }, { status: 400 })
  if (ctx.received.some((r) => r.id === fileId)) return NextResponse.json({ ok: true })

  const conn = await getDriveConnection(ctx.brandId)
  if (!conn) return NextResponse.json({ error: "The brand's Google Drive is disconnected." }, { status: 503 })

  try {
    const folderId = await creatorFolder(ctx, conn)
    const meta = await getDriveFileMeta(conn.accessToken, fileId)
    if (!meta || meta.trashed || !meta.parents.includes(folderId)) {
      return NextResponse.json({ error: "That file isn't in this upload folder." }, { status: 400 })
    }
    await shareWithLink(conn.accessToken, meta.id).catch((e) => console.warn("[ugc-upload] share:", (e as Error).message))
    await recordReceived(ctx, {
      id: meta.id, kind: "file", name: meta.name, url: meta.webViewLink,
      size: meta.size || null, mimeType: meta.mimeType, at: new Date().toISOString(), by: "creator",
    }, { userId: null })
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error("[ugc-upload] complete:", err instanceof Error ? err.message : err)
    return NextResponse.json({ error: "The file arrived but couldn't be recorded. Please tell the brand." }, { status: 502 })
  }
}
