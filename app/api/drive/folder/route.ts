import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { GDRIVE_KEY, getDriveConnection, getDriveFolder } from "@/lib/google-drive"

// "Choose folder" for a brand's connected Google Drive (Settings → Integrations).
//
// The app only has the drive.file scope, so it can't list or write a folder it
// didn't create. Google Picker fixes that: a folder the user picks there is
// granted to the app. GET hands the browser what the Picker needs; POST saves
// the picked folder after checking the app can really reach it.

async function ownedBrand(brandId: string | null, userId: string) {
  if (!brandId) return null
  return prisma.brand.findFirst({ where: { id: brandId, owner_id: userId }, select: { id: true } })
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const brand = await ownedBrand(req.nextUrl.searchParams.get("brandId"), session.user.id)
  if (!brand) return NextResponse.json({ error: "Workspace not found" }, { status: 404 })

  const apiKey = process.env.GOOGLE_PICKER_API_KEY
  if (!apiKey) {
    console.error("[drive/folder] GOOGLE_PICKER_API_KEY is not set")
    return NextResponse.json({ error: "Choosing a folder isn't available yet. Please try again later." }, { status: 503 })
  }
  const drive = await getDriveConnection(brand.id)
  if (!drive) return NextResponse.json({ error: "Google Drive isn't connected. Connect it again first." }, { status: 409 })

  // The owner's own short-lived drive.file token, only shown to the brand owner.
  return NextResponse.json({
    accessToken: drive.accessToken,
    apiKey,
    // The Cloud project number — the numeric prefix of the OAuth client id.
    appId: (process.env.GOOGLE_CLIENT_ID ?? "").split("-")[0],
  })
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const body = (await req.json().catch(() => ({}))) as { brandId?: string; folderId?: string }
  const brand = await ownedBrand(body.brandId ?? null, session.user.id)
  if (!brand) return NextResponse.json({ error: "Workspace not found" }, { status: 404 })
  if (typeof body.folderId !== "string" || !/^[\w-]{10,}$/.test(body.folderId)) {
    return NextResponse.json({ error: "Invalid folder" }, { status: 400 })
  }

  const drive = await getDriveConnection(brand.id)
  if (!drive) return NextResponse.json({ error: "Google Drive isn't connected. Connect it again first." }, { status: 409 })
  const folder = await getDriveFolder(drive.accessToken, body.folderId)
  if (!folder) return NextResponse.json({ error: "Instroom can't reach that folder. Pick it again." }, { status: 400 })

  const row = await prisma.integrationConnection.findUnique({
    where: { brand_id_integration_key: { brand_id: brand.id, integration_key: GDRIVE_KEY } },
    select: { config: true },
  })
  const config = (row?.config as Record<string, unknown> | null) ?? {}
  await prisma.integrationConnection.update({
    where: { brand_id_integration_key: { brand_id: brand.id, integration_key: GDRIVE_KEY } },
    data: { config: { ...config, folderId: folder.id, folderName: folder.name, folderPicked: true } },
  })
  return NextResponse.json({ folderName: folder.name, folderUrl: `https://drive.google.com/drive/folders/${folder.id}` })
}
