import { NextRequest, NextResponse } from "next/server"
import crypto from "crypto"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { hasBrandCapability } from "@/lib/permissions"
import { readReceived } from "@/lib/content-received"
import { getDriveFileMeta, shareWithLink } from "@/lib/google-drive"
import { parseDetails } from "@/lib/post-tracker/apply"
import { collabTypeOf } from "@/lib/collab-types"
import { creatorFolder, getDriveConnection, recordReceived, resolveUploadCode, rotateUploadLink, updateDetails, uploadCode, uploadPath } from "@/lib/ugc-upload"

// Post tab › Content received (UGC, INS-049), for the brand team.
//   GET                                  → upload link, received items, Drive status
//   POST { action: "rotate" }            → new upload link (the old one stops working)
//   POST { action: "add-link", url, name } → add a link by hand
//   POST { action: "complete-upload", fileId } → record a file the team uploaded
//   DELETE ?id=…                         → remove an item from the list (the Drive file stays)
// Viewing needs Post Tracker access; changes need the approve capability
// (owner / manager), like the rest of the Post tab.

type Params = { params: Promise<{ brandId: string; brandInfluencerId: string }> }

async function authorize(brandId: string, brandInfluencerId: string, write: boolean) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  const brand = await prisma.brand.findFirst({
    where: { id: brandId, OR: [{ owner_id: session.user.id }, { members: { some: { user_id: session.user.id } } }] },
    select: { id: true },
  })
  if (!brand) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) }
  if (write && !(await hasBrandCapability(brandId, session.user.id, "approveInfluencers"))) {
    return { error: NextResponse.json({ error: "Only the owner or a manager can change this." }, { status: 403 }) }
  }
  const row = await prisma.brandInfluencer.findFirst({
    where: { id: brandInfluencerId, brand_id: brandId },
    select: { id: true, product_details: true },
  })
  if (!row) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) }
  return { userId: session.user.id, userName: session.user.name || session.user.email || "Team", row }
}

function linkUrl(req: NextRequest, code: string) {
  return `${new URL(req.url).origin}${uploadPath(code)}`
}

export async function GET(req: NextRequest, { params }: Params) {
  const { brandId, brandInfluencerId } = await params
  const auth = await authorize(brandId, brandInfluencerId, false)
  if ("error" in auth) return auth.error
  const details = parseDetails(auth.row.product_details) ?? {}
  const driveRow = await prisma.integrationConnection.findUnique({
    where: { brand_id_integration_key: { brand_id: brandId, integration_key: "gdrive" } },
    select: { connected: true },
  })
  return NextResponse.json({
    uploadUrl: linkUrl(req, uploadCode(auth.row.id, details)),
    received: readReceived(details),
    driveConnected: !!driveRow?.connected,
    isUgc: collabTypeOf(details) === "ugc",
  })
}

export async function POST(req: NextRequest, { params }: Params) {
  const { brandId, brandInfluencerId } = await params
  const auth = await authorize(brandId, brandInfluencerId, true)
  if ("error" in auth) return auth.error
  const body = await req.json().catch(() => ({}))

  try {
    if (body.action === "rotate") {
      const code = await rotateUploadLink(auth.row.id)
      return NextResponse.json({ uploadUrl: linkUrl(req, code) })
    }

    if (body.action === "add-link") {
      const url = typeof body.url === "string" ? body.url.trim() : ""
      if (!/^https?:\/\/\S+$/i.test(url) || url.length > 1000) {
        return NextResponse.json({ error: "Paste a full link starting with https://" }, { status: 400 })
      }
      const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 180) : "Link"
      const received = await recordReceived({ brandInfluencerId: auth.row.id, brandId }, {
        id: `link_${crypto.randomUUID()}`, kind: "link", name, url, size: null, mimeType: null,
        at: new Date().toISOString(), by: auth.userName,
      }, { userId: auth.userId })
      return NextResponse.json({ received })
    }

    if (body.action === "complete-upload") {
      const fileId = typeof body.fileId === "string" ? body.fileId.trim() : ""
      const ctx = await resolveUploadCode(uploadCode(auth.row.id, parseDetails(auth.row.product_details) ?? {}))
      const conn = await getDriveConnection(brandId)
      if (!fileId || !ctx || !conn) return NextResponse.json({ error: "Couldn't record the file." }, { status: 400 })
      const folderId = await creatorFolder(ctx, conn)
      const meta = await getDriveFileMeta(conn.accessToken, fileId)
      if (!meta || meta.trashed || !meta.parents.includes(folderId)) {
        return NextResponse.json({ error: "That file isn't in this creator's folder." }, { status: 400 })
      }
      await shareWithLink(conn.accessToken, meta.id).catch((e) => console.warn("[content-received] share:", (e as Error).message))
      const received = await recordReceived(ctx, {
        id: meta.id, kind: "file", name: meta.name, url: meta.webViewLink, size: meta.size || null,
        mimeType: meta.mimeType, at: new Date().toISOString(), by: auth.userName,
      }, { userId: auth.userId })
      return NextResponse.json({ received })
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 })
  } catch (err) {
    console.error("[content-received] POST:", err instanceof Error ? err.message : err)
    return NextResponse.json({ error: "Couldn't save. Please try again." }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { brandId, brandInfluencerId } = await params
  const auth = await authorize(brandId, brandInfluencerId, true)
  if ("error" in auth) return auth.error
  const id = new URL(req.url).searchParams.get("id") ?? ""
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 })
  try {
    const details = await updateDetails(auth.row.id, (d) => {
      d.contentReceived = readReceived(d).filter((x) => x.id !== id)
    })
    return NextResponse.json({ received: readReceived(details) })
  } catch (err) {
    console.error("[content-received] DELETE:", err instanceof Error ? err.message : err)
    return NextResponse.json({ error: "Couldn't remove it. Please try again." }, { status: 500 })
  }
}
