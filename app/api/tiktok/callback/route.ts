import crypto from "crypto"
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { appBaseUrl } from "@/lib/app-url"
import { verifyConnectToken } from "@/lib/tiktok-connect-link"
import { normaliseHandle } from "@/lib/scrapecreators"
import {
  exchangeCode,
  fetchUserInfo,
  revokeToken,
  syncTikTokConnection,
  tiktokRedirectUri,
  tokenColumns,
} from "@/lib/tiktok-display"
import { OAUTH_COOKIE } from "../oauth-cookie"

// TikTok sends the creator back here with ?code&state (or ?error).
// The registered redirect URI in the TikTok portal must be exactly this route.
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams
  const done = (query: string) => {
    const res = NextResponse.redirect(new URL(`/connect/tiktok?${query}`, req.url))
    res.cookies.set(OAUTH_COOKIE, "", { path: "/api/tiktok", maxAge: 0 })
    return res
  }
  const fail = (reason: string) => done(`status=error&reason=${encodeURIComponent(reason)}`)

  if (params.get("error")) return fail(params.get("error") === "access_denied" ? "denied" : "tiktok_error")

  // ── CSRF: state must match the cookie set by /api/tiktok/authorize ─────────
  const [cookieState, connectToken] = (req.cookies.get(OAUTH_COOKIE)?.value ?? "").split("|")
  const state = params.get("state") ?? ""
  const code = params.get("code")
  if (
    !code ||
    !cookieState ||
    cookieState.length !== state.length ||
    !crypto.timingSafeEqual(Buffer.from(cookieState), Buffer.from(state))
  ) {
    return fail("session_expired")
  }
  const link = verifyConnectToken(connectToken)
  if (!link) return fail("invalid_link")

  const influencer = await prisma.influencer.findUnique({
    where: { id: link.i },
    select: { id: true, handle: true },
  })
  if (!influencer) return fail("invalid_link")

  // ── Exchange the code and find out which TikTok account this is ───────────
  const tokens = await exchangeCode(code, tiktokRedirectUri(appBaseUrl(req)))
  if (!tokens.ok) return fail("token_exchange_failed")

  const user = await fetchUserInfo(tokens.data.access_token)
  if (!user.ok) return fail(user.code === "scope_not_authorized" ? "missing_scopes" : "profile_failed")

  // The creator must sign in as the account the brand added. Otherwise a
  // different account's numbers would be written onto this profile.
  if (normaliseHandle(user.data.username) !== normaliseHandle(influencer.handle)) {
    await revokeToken(tokens.data.access_token)
    return done(
      `status=error&reason=wrong_account&got=${encodeURIComponent(user.data.username ?? "")}` +
        `&want=${encodeURIComponent(normaliseHandle(influencer.handle))}`,
    )
  }

  // ── Save (one connection per influencer and per TikTok account) ──────────
  const identity = {
    open_id: tokens.data.open_id,
    username: user.data.username ?? null,
    display_name: user.data.display_name ?? null,
    avatar_url: user.data.avatar_url ?? null,
    connected_by_brand: link.b,
    last_error: null,
  }
  try {
    await prisma.$transaction([
      prisma.tikTokConnection.deleteMany({
        where: { open_id: tokens.data.open_id, NOT: { influencer_id: influencer.id } },
      }),
      prisma.tikTokConnection.upsert({
        where: { influencer_id: influencer.id },
        create: { influencer_id: influencer.id, ...identity, ...tokenColumns(tokens.data) },
        update: { ...identity, ...tokenColumns(tokens.data) },
      }),
    ])
  } catch (err) {
    const e = err as { code?: string; message?: string }
    console.error("[tiktok-callback] save failed", e?.code, e?.message)
    return fail("save_failed")
  }

  // First sync straight away so the brand sees verified numbers. A failure here
  // is not fatal: the connection is saved and can be synced from the profile.
  await syncTikTokConnection(influencer.id).catch((err) =>
    console.error("[tiktok-callback] first sync failed", err?.message),
  )

  return done(`status=connected&u=${encodeURIComponent(user.data.username ?? "")}`)
}
