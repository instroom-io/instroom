import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"

// Starts the free Basic plan. Paid plans come only from Polar, Shopify or an
// early access approval, never from here (INS-145).
export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions)
    
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      )
    }

    const body = await req.json().catch(() => null)
    if (body?.planName !== "basic") {
      return NextResponse.json({ error: "Only the free Basic plan can be started here." }, { status: 400 })
    }

    // Get the plan
    const plan = await prisma.subscriptionPlan.findUnique({
      where: { name: "basic" },
    })

    if (!plan) {
      return NextResponse.json({ error: "Invalid plan" }, { status: 400 })
    }

    // Check if user already has an active or trialing subscription
    const existingSubscription = await prisma.userSubscription.findFirst({
      where: {
        user_id: session.user.id,
        status: { in: ["active", "trialing"] },
      },
    })

    if (existingSubscription) {
      return NextResponse.json(
        { error: "User already has an active subscription or ongoing trial" },
        { status: 400 }
      )
    }

    // Free forever, so no end date.
    const subscription = await prisma.userSubscription.create({
      data: {
        user_id: session.user.id,
        plan_id: plan.id,
        billing_cycle: body.cycle === "yearly" ? "yearly" : "monthly",
        status: "active",
        started_at: new Date(),
        current_period_start: new Date(),
        current_period_end: null,
      },
      include: {
        plan: true,
      },
    })

    return NextResponse.json({
      success: true,
      subscription,
      message: "You're on the free Basic plan — free forever, no trial to expire.",
    })
  } catch (error) {
    console.error("Error starting trial:", error)
    return NextResponse.json(
      { error: "Failed to start trial" },
      { status: 500 }
    )
  }
}
