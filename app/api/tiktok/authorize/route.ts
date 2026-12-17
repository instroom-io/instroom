import crypto from "crypto"
import { NextRequest, NextResponse } from "next/server"
import { appBaseUrl } from "@/lib/app-url"
import { verifyConnectToken } from "@/lib/tiktok-connect-link"
import { buildAuthorizeUrl, isTikTokConfigured, tiktokRedirectUri } from "@/lib/tiktok-display"
import { OAUTH_COOKIE, OAUTH_COOKIE_MAX_AGE } from "../oauth-cookie"

// GET ?t=<connect token> — public (the creator has no Instroom login).
// Remembers a random state plus the connect token in a short-lived httpOnly
// cookie, then sends the creator to TikTok's consent page.
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("t")
  const fail = (reason: string) => NextResponse.redirect(new URL(`/connect/tiktok?status=error&reason=${reason}`, req.url))

  if (!isTikTokConfigured()) return fail("not_configured")
  if (!verifyConnectToken(token)) return fail("invalid_link")

  const state = crypto.randomBytes(24).toString("base64url")
  const res = NextResponse.redirect(buildAuthorizeUrl(state, tiktokRedirectUri(appBaseUrl(req))))
  res.cookies.set(OAUTH_COOKIE, `${state}|${token}`, {
    httpOnly: true,
    secure: req.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/api/tiktok",
    maxAge: OAUTH_COOKIE_MAX_AGE,
  })
  return res
}
