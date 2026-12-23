import { NextRequest, NextResponse } from "next/server"
import bcrypt from "bcryptjs"
import { prisma } from "@/lib/prisma"
import { readGoogleLinkTicket } from "@/lib/google-link"
import { verifyAndConsumeBackupCode, verifyTwoFactorCode } from "@/lib/two-factor"

/** No password: returns email and 2FA need. Right password (and code): links Google. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const ticket = readGoogleLinkTicket(body.ticket)
  if (!ticket) {
    return NextResponse.json({ error: "This link has expired. Please click Sign in with Google again." }, { status: 400 })
  }

  const user = await prisma.user.findUnique({ where: { id: ticket.userId } })
  if (!user || user.email.toLowerCase() !== ticket.email.toLowerCase() || !user.password_hash) {
    return NextResponse.json({ error: "This link has expired. Please click Sign in with Google again." }, { status: 400 })
  }

  if (typeof body.password !== "string" || !body.password) {
    return NextResponse.json({ email: user.email, twoFactor: user.two_factor_enabled })
  }

  if (!(await bcrypt.compare(body.password, user.password_hash))) {
    return NextResponse.json({ error: "Wrong password." }, { status: 401 })
  }

  if (user.two_factor_enabled) {
    const code = typeof body.twoFactorCode === "string" ? body.twoFactorCode.trim() : ""
    if (!code) return NextResponse.json({ error: "Enter your authentication code.", twoFactor: true }, { status: 401 })
    const totpOk = user.two_factor_secret ? verifyTwoFactorCode(code, user.two_factor_secret) : false
    if (!totpOk) {
      const { valid, remaining } = await verifyAndConsumeBackupCode(code, (user.two_factor_backup_codes as string[]) || [])
      if (!valid) return NextResponse.json({ error: "Invalid authentication code.", twoFactor: true }, { status: 401 })
      await prisma.user.update({ where: { id: user.id }, data: { two_factor_backup_codes: remaining } })
    }
  }

  const existing = await prisma.account.findUnique({
    where: { provider_providerAccountId: { provider: "google", providerAccountId: ticket.googleId } },
    select: { userId: true },
  })
  if (existing && existing.userId !== user.id) {
    return NextResponse.json({ error: "This Google account is already connected to another Instroom login." }, { status: 409 })
  }
  if (!existing) {
    await prisma.account.create({
      data: { userId: user.id, type: "oauth", provider: "google", providerAccountId: ticket.googleId },
    })
  }

  return NextResponse.json({ linked: true })
}
