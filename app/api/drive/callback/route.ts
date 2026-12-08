import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { encrypt } from "@/lib/crypto"
import { DRIVE_REDIRECT_PATH, GDRIVE_KEY, ensureFolder, getDriveFolder } from "@/lib/google-drive"

// Google sends the brand owner back here after "Connect Google Drive".
export async function GET(req: NextRequest) {
  const back = (status: string, brandId?: string) => {
    const url = new URL("/dashboard/settings/integrations", req.url)
    if (brandId) url.searchParams.set("brandId", brandId)
    url.searchParams.set("gdrive", status)
    return NextResponse.redirect(url)
  }

  const code = req.nextUrl.searchParams.get("code")
  const stateParam = req.nextUrl.searchParams.get("state")

  let userId: string | undefined
  let brandId: string | undefined
  try {
    ;({ userId, brandId } = JSON.parse(Buffer.from(stateParam ?? "", "base64url").toString("utf-8")))
  } catch {
    return back("error")
  }
  if (req.nextUrl.searchParams.get("error") || !code) return back("error", brandId)

  // CSRF guard: the state must belong to the signed-in user, who must own the brand.
  const session = await getServerSession(authOptions)
  if (!session?.user?.id || session.user.id !== userId || !brandId) return back("error", brandId)
  const brand = await prisma.brand.findFirst({
    where: { id: brandId, owner_id: session.user.id },
    select: { id: true, name: true },
  })
  if (!brand) return back("error", brandId)

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID!,
        client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: `${process.env.NEXTAUTH_URL}${DRIVE_REDIRECT_PATH}`,
        grant_type: "authorization_code",
      }),
    })
    const tokens = await tokenRes.json()
    if (!tokenRes.ok || !tokens.access_token || !tokens.refresh_token) {
      console.error("[drive/callback] token exchange failed:", tokens.error ?? tokenRes.status)
      return back("error", brandId)
    }
    // The user can untick the Drive box on Google's consent screen.
    if (!String(tokens.scope ?? "").includes("drive.file")) return back("no_permission", brandId)

    const profile = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    }).then((r) => r.json())

    // Reconnecting keeps a folder the owner picked (Choose folder), if this
    // Google account can still reach it; otherwise the default folder.
    const previous = await prisma.integrationConnection.findUnique({
      where: { brand_id_integration_key: { brand_id: brandId, integration_key: GDRIVE_KEY } },
      select: { config: true },
    })
    const prev = (previous?.config as Record<string, unknown> | null) ?? {}
    const picked = prev.folderPicked === true && typeof prev.folderId === "string"
      ? await getDriveFolder(tokens.access_token, prev.folderId)
      : null
    const folder = picked ?? { id: await ensureFolder(tokens.access_token, `Instroom - ${brand.name}`), name: `Instroom - ${brand.name}` }
    const config = {
      refreshTokenEncrypted: encrypt(tokens.refresh_token),
      folderId: folder.id,
      folderName: folder.name,
      ...(picked ? { folderPicked: true } : {}),
    }

    await prisma.integrationConnection.upsert({
      where: { brand_id_integration_key: { brand_id: brandId, integration_key: GDRIVE_KEY } },
      create: {
        brand_id: brandId,
        integration_key: GDRIVE_KEY,
        connected: true,
        connected_as: profile.email ?? null,
        config,
      },
      update: {
        connected: true,
        connected_as: profile.email ?? null,
        config,
      },
    })
  } catch (err) {
    console.error("[drive/callback]", (err as Error).message)
    return back("error", brandId)
  }

  return back("connected", brandId)
}
