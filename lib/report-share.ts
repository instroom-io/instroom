import "server-only"
import crypto from "crypto"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"


export type ShareFilters = {
  platform: string
  niche: string
  location: string
  dateRange: string
  dateFrom: string
  dateTo: string
}

const text = (v: unknown, max = 100) => (typeof v === "string" ? v.slice(0, max) : "")

export function cleanShareFilters(raw: unknown): ShareFilters {
  const f = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const dateRange = text(f.dateRange, 20) || "all"
  const date = (v: unknown) => (dateRange === "custom" && /^\d{4}-\d{2}-\d{2}$/.test(text(v, 10)) ? text(v, 10) : "")
  return {
    platform: text(f.platform) || "all",
    niche: text(f.niche) || "all",
    location: text(f.location) || "all",
    dateRange,
    dateFrom: date(f.dateFrom),
    dateTo: date(f.dateTo),
  }
}

export const newShareToken = () => crypto.randomBytes(32).toString("base64url")

/** The link if it exists, with its brand name; revoked links are returned too. */
export async function findShareLink(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null
  return prisma.reportShareLink.findUnique({
    where: { token },
    select: { brand_id: true, filters: true, revoked_at: true, brand: { select: { name: true } } },
  })
}

export async function brandRole(brandId: string) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return null
  const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { owner_id: true } })
  if (!brand) return null
  if (brand.owner_id === session.user.id) return { userId: session.user.id, role: "owner" }
  const member = await prisma.brandMember.findFirst({
    where: { brand_id: brandId, user_id: session.user.id },
    select: { role: true },
  })
  return member ? { userId: session.user.id, role: member.role } : null
}

/** Plans with white-label reports. */
const WHITE_LABEL_PLANS = ["agency"]

/** "Made with Instroom" footer: the workspace setting wins, unset follows the owner's plan. */
export async function showReportFooter(brandId: string): Promise<boolean> {
  const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { owner_id: true, report_footer: true } })
  if (!brand) return true
  if (brand.report_footer !== null) return brand.report_footer
  const sub = await prisma.userSubscription.findUnique({
    where: { user_id: brand.owner_id },
    select: { status: true, plan: { select: { name: true } } },
  })
  const active = !!sub && ["active", "trialing"].includes(sub.status)
  return !(active && WHITE_LABEL_PLANS.includes(sub!.plan.name))
}
