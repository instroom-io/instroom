import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { createPolarPortalUrl } from "@/lib/polar"

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const sub = await prisma.userSubscription.findUnique({
    where: { user_id: session.user.id },
    select: { billing_provider: true, payment_customer_id: true },
  })
  if (sub?.billing_provider !== "polar") return NextResponse.json({ error: "No card billing on this account." }, { status: 404 })

  const origin = process.env.NEXTAUTH_URL || req.nextUrl.origin
  try {
    const url = await createPolarPortalUrl(session.user.id, `${origin}/dashboard/settings/billing`, sub.payment_customer_id)
    return NextResponse.json({ url })
  } catch (error) {
    console.error("[polar] portal failed", error)
    return NextResponse.json({ error: "Couldn't open billing. Please try again." }, { status: 502 })
  }
}
