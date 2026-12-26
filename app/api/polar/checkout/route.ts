import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { shopifyBillingBlock } from "@/lib/shopify-billing"
import { createPolarCheckout, hasActivePolarPlan, linkExistingPolarSubscription, polarProductId, type Cycle, type PaidPlan } from "@/lib/polar"

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Please log in first." }, { status: 401 })
  const userId = session.user.id

  const body = await req.json().catch(() => ({}))
  const plan = body.plan as PaidPlan
  const cycle: Cycle = body.cycle === "yearly" ? "yearly" : "monthly"
  if (plan !== "solo" && plan !== "team") return NextResponse.json({ error: "Invalid plan" }, { status: 400 })

  const blocked = await shopifyBillingBlock(userId)
  if (blocked) return blocked

  // A second checkout would start a second subscription.
  if (await hasActivePolarPlan(userId)) {
    return NextResponse.json(
      { error: "You already have a paid plan. Change it with Manage billing in Settings → Billing.", manage: true },
      { status: 409 }
    )
  }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } })

  // Already paid with this email: link it; Polar would refuse a new checkout.
  if (user?.email) {
    const linked = await linkExistingPolarSubscription(userId, user.email).catch((error) => {
      console.error("[polar] existing subscription lookup failed", error)
      return null
    })
    if (linked) {
      const name = linked === "solo" ? "Solo" : "Team"
      return NextResponse.json({ linked, message: `Your ${name} plan is active.` })
    }
  }

  const productId = polarProductId(plan, cycle)
  if (!productId) return NextResponse.json({ error: "Checkout isn't set up yet. Please email billing@instroom.io." }, { status: 503 })

  const gaId = (v: unknown) => (typeof v === "string" && /^[\d.]{1,60}$/.test(v) ? v : null)
  const ga = { clientId: gaId(body.ga?.clientId), sessionId: gaId(body.ga?.sessionId) }

  const origin = process.env.NEXTAUTH_URL || req.nextUrl.origin

  try {
    const url = await createPolarCheckout({
      productId,
      userId,
      email: user?.email ?? null,
      name: user?.name ?? null,
      plan,
      cycle,
      ga,
      successUrl: `${origin}/dashboard/settings/billing?checkout=success&checkout_id={CHECKOUT_ID}`,
      returnUrl: `${origin}/choose-plan/payment?plan=${plan}&cycle=${cycle}`,
    })
    return NextResponse.json({ url })
  } catch (error) {
    console.error("[polar] checkout failed", error)
    return NextResponse.json({ error: "Couldn't open checkout. Please try again or email billing@instroom.io." }, { status: 502 })
  }
}
