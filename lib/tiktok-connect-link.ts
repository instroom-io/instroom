import "server-only"

// ─── Signed "Connect your TikTok" links ──────────────────────────────────────
// Creators are not Instroom users, so a brand sends them a link instead. The
// token names the influencer and brand and expires; it is HMAC-signed so a
// creator can't edit it to attach their TikTok to someone else's profile.
//
// Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256)
// Secret: TIKTOK_LINK_SECRET, or NEXTAUTH_SECRET when that isn't set.

import crypto from "crypto"

const LINK_TTL_MS = 14 * 24 * 60 * 60 * 1000 // 14 days

export interface ConnectLinkPayload {
  /** Influencer.id */
  i: string
  /** Brand.id that created the link */
  b: string
  /** Expiry, ms since epoch */
  e: number
}

function secret(): string {
  const s = process.env.TIKTOK_LINK_SECRET || process.env.NEXTAUTH_SECRET
  if (!s) throw new Error("TIKTOK_LINK_SECRET or NEXTAUTH_SECRET must be set")
  return s
}

function sign(data: string): string {
  return crypto.createHmac("sha256", secret()).update(`tiktok-connect:${data}`).digest("base64url")
}

export function createConnectToken(influencerId: string, brandId: string): { token: string; expiresAt: Date } {
  const payload: ConnectLinkPayload = { i: influencerId, b: brandId, e: Date.now() + LINK_TTL_MS }
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url")
  return { token: `${data}.${sign(data)}`, expiresAt: new Date(payload.e) }
}

/** The payload when the token is genuine and unexpired, otherwise null. */
export function verifyConnectToken(token: string | null | undefined): ConnectLinkPayload | null {
  if (!token) return null
  const [data, sig] = token.split(".")
  if (!data || !sig) return null
  const expected = Buffer.from(sign(data))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null
  try {
    const p = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as ConnectLinkPayload
    if (typeof p.i !== "string" || typeof p.b !== "string" || typeof p.e !== "number") return null
    return p.e > Date.now() ? p : null
  } catch {
    return null
  }
}
