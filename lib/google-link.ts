import "server-only"
import crypto from "crypto"

// Signed proof of a Google sign-in, so the password is confirmed before linking.

const TTL_MS = 15 * 60 * 1000

export type GoogleLinkTicket = { userId: string; email: string; googleId: string; exp: number }

function sign(payload: string) {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) throw new Error("NEXTAUTH_SECRET is not set")
  return crypto.createHmac("sha256", secret).update(`google-link.${payload}`).digest("base64url")
}

export function createGoogleLinkTicket(userId: string, email: string, googleId: string): string {
  const payload = Buffer.from(JSON.stringify({ userId, email, googleId, exp: Date.now() + TTL_MS })).toString("base64url")
  return `${payload}.${sign(payload)}`
}

export function readGoogleLinkTicket(ticket: unknown): GoogleLinkTicket | null {
  if (typeof ticket !== "string" || ticket.length > 2000) return null
  const [payload, sig] = ticket.split(".")
  if (!payload || !sig) return null
  const expected = Buffer.from(sign(payload))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as GoogleLinkTicket
    if (!data.userId || !data.email || !data.googleId || typeof data.exp !== "number" || data.exp < Date.now()) return null
    return data
  } catch {
    return null
  }
}
