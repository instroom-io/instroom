import { NextRequest, NextResponse } from "next/server"
import { verifyShopifyWebhook, isValidShopDomain } from "@/lib/shopify-oauth"
import { syncShopifyBillingForShop } from "@/lib/shopify-billing"

// Plan approved, changed or cancelled: re-read it.
export async function POST(req: NextRequest) {
  const rawBody = await req.text()
  if (!verifyShopifyWebhook(rawBody, req.headers.get("x-shopify-hmac-sha256"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const shop = req.headers.get("x-shopify-shop-domain")
  if (shop && isValidShopDomain(shop)) {
    await syncShopifyBillingForShop(shop).catch((error) => console.error("[app-subscriptions-update] sync failed", error))
  }
  return NextResponse.json({ received: true }, { status: 200 })
}
