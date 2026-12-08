import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { DRIVE_REDIRECT_PATH, DRIVE_SCOPE } from "@/lib/google-drive"

// Starts "Connect Google Drive" for one brand (Settings → Integrations).
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.redirect(new URL("/login", req.url))

  const brandId = req.nextUrl.searchParams.get("brandId")
  const brand = brandId
    ? await prisma.brand.findFirst({ where: { id: brandId, owner_id: session.user.id }, select: { id: true } })
    : null
  if (!brand) {
    return NextResponse.redirect(new URL("/dashboard/settings/integrations?gdrive=error", req.url))
  }

  const state = Buffer.from(JSON.stringify({ userId: session.user.id, brandId: brand.id })).toString("base64url")
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: `${process.env.NEXTAUTH_URL}${DRIVE_REDIRECT_PATH}`,
    response_type: "code",
    scope: ["openid", "email", DRIVE_SCOPE].join(" "),
    access_type: "offline",
    // consent every time so Google always returns a refresh token
    prompt: "consent select_account",
    state,
  })
  return NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`)
}
