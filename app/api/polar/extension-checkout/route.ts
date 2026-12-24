// POST /api/polar/extension-checkout — start an Extension Pro checkout.

import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { getExtensionTier } from "@/lib/extension-credits"
import { shopifyBillingBlock } from "@/lib/shopify-billing"
import { createPolarCheckout, polarExtensionProductId, type Cycle } from "@/lib/polar"

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Please log in first." }, { status: 401 })
  const userId = session.user.id

  const body = await req.json().catch(() => ({}))
  const cycle: Cycle = body.cycle === "monthly" ? "monthly" : "yearly"

  const blocked = await shopifyBillingBlock(userId)
  if (blocked) return blocked

  const tier = await getExtensionTier(userId)
  if (tier !== "free") {
    return NextResponse.json(
      {
        error: tier === "pro"
          ? "You already have Extension Pro."
          : "The extension is already included in your Instroom plan.",
      },
      { status: 409 }
    )
  }

  const productId = polarExtensionProductId(cycle)
  if (!productId) {
    return NextResponse.json({ error: "Checkout isn't set up yet. Please email billing@instroom.io." }, { status: 503 })
  }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } })
  const origin = process.env.NEXTAUTH_URL || req.nextUrl.origin
  try {
    const url = await createPolarCheckout({
      productId,
      userId,
      email: user?.email ?? null,
      name: user?.name ?? null,
      plan: "extension",
      cycle,
      ga: { clientId: null, sessionId: null },
      successUrl: `${origin}/extension/pro?checkout=success`,
      returnUrl: `${origin}/extension/pro`,
    })
    return NextResponse.json({ url })
  } catch (error) {
    console.error("[polar] extension checkout failed", error)
    return NextResponse.json(
      { error: "Couldn't open checkout. Please try again or email billing@instroom.io." },
      { status: 502 }
    )
  }
}
