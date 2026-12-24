import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma, withDbRetry } from "@/lib/prisma"
import { NextResponse } from "next/server"
import { isDatabaseCapacityError, databaseCapacityResponse } from "@/lib/db-capacity"
import { maybeSyncShopifyBilling } from "@/lib/shopify-billing"

export async function GET(request: Request) {
  try {
    const session = await getServerSession(authOptions)

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const brandId = searchParams.get("brandId")

    // Entitlements belong to the brand (its owner's plan), not necessarily
    // the calling user — a team member has no subscription of their own.
    let targetUserId = session.user.id

    if (brandId) {
      // Retried like the other reads this page fires on mount — see the note
      // in the pipeline route. Transient-only; a real exhaustion still 503s.
      const brand = await withDbRetry(() => prisma.brand.findUnique({ where: { id: brandId } }))

      if (!brand) {
        return NextResponse.json({ error: "Workspace not found" }, { status: 404 })
      }

      const isOwner = brand.owner_id === session.user.id
      const isMember = isOwner
        ? true
        : !!(await prisma.brandMember.findFirst({
            where: { brand_id: brandId, user_id: session.user.id },
          }))

      if (!isMember) {
        return NextResponse.json(
          { error: "You don't have access to this workspace" },
          { status: 403 }
        )
      }

      targetUserId = brand.owner_id
    }

    await maybeSyncShopifyBilling(targetUserId)

    const subscription = await withDbRetry(() => prisma.userSubscription.findUnique({
      where: { user_id: targetUserId },
      include: { plan: true },
    }))

    if (!subscription) {
      // No subscription = free tier
      return NextResponse.json({
        status: "free",
        subscription: null,
        isExpired: false,
        isExpiringSoon: false,
        daysUntilExpiry: null,
      })
    }

    // Calculate days until expiry
    const now = new Date()
    const endDate = subscription.current_period_end
    const daysUntilExpiry = endDate
      ? Math.ceil((endDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
      : null

    // Determine if expired
    const isExpired =
      subscription.status === "cancelled" ||
      subscription.status === "paused" ||
      (endDate && endDate < now)

    // Expiring within 7 days; Shopify and Polar plans auto-renew.
    const autoRenews = subscription.billing_provider === "shopify" || subscription.billing_provider === "polar"
    const isExpiringSoon =
      !autoRenews && !isExpired && endDate && daysUntilExpiry !== null && daysUntilExpiry <= 7

    return NextResponse.json({
      status: subscription.status,
      subscription: {
        id: subscription.id,
        plan_id: subscription.plan_id,
        plan: {
          name: subscription.plan.name,
          display_name: subscription.plan.display_name,
          max_influencers: subscription.plan.max_influencers,
        },
        billing_cycle: subscription.billing_cycle,
        current_period_end: endDate?.toISOString() ?? null,
        current_period_start: subscription.current_period_start?.toISOString() ?? null,
        ended_at: subscription.ended_at?.toISOString() ?? null,
        billing_provider: subscription.billing_provider,
      },
      isExpired,
      isExpiringSoon,
      daysUntilExpiry,
    })
  } catch (error) {
    console.error("Error fetching subscription status:", error)
    if (isDatabaseCapacityError(error)) return databaseCapacityResponse()
    return NextResponse.json(
      { error: "Failed to fetch subscription status" },
      { status: 500 }
    )
  }
}
