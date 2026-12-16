import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { getShopifyConnection } from "@/lib/shopify-connection"
import { deleteShopifyWebhooks } from "@/lib/shopify"
import { GDRIVE_KEY } from "@/lib/google-drive"
import { decrypt } from "@/lib/crypto"

const GOAFFPRO_KEY = "goaffpro"
const SHOPIFY_KEY = "shopify"
const SUPPORTED_KEYS = [GOAFFPRO_KEY, SHOPIFY_KEY, GDRIVE_KEY]

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions)

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const body = await req.json().catch(() => ({}))
    const integrationKey = body?.id as string | undefined
    if (!integrationKey || !SUPPORTED_KEYS.includes(integrationKey)) {
      return NextResponse.json({ error: "Unsupported integration" }, { status: 400 })
    }

    const brandId = body?.brandId as string | undefined

    if (!brandId) {
      return NextResponse.json({ error: "brandId is required" }, { status: 400 })
    }

    const brand = await prisma.brand.findFirst({
      where: { id: brandId, owner_id: session.user.id },
      select: { id: true },
    })

    if (!brand) {
      return NextResponse.json({ error: "Workspace not found" }, { status: 404 })
    }

    // Remove webhooks while the token works; keep shopDomain for GDPR requests.
    let shopDomain: string | undefined
    if (integrationKey === SHOPIFY_KEY) {
      const shopify = await getShopifyConnection(brandId)
      if (shopify) {
        shopDomain = shopify.shopDomain
        await deleteShopifyWebhooks(shopify.shopDomain, shopify.accessToken)
      }
    }

    // Drive: revoke our access at Google too (best-effort). Files already saved stay in their Drive.
    if (integrationKey === GDRIVE_KEY) {
      const row = await prisma.integrationConnection.findUnique({
        where: { brand_id_integration_key: { brand_id: brandId, integration_key: GDRIVE_KEY } },
        select: { config: true },
      })
      const encrypted = (row?.config as Record<string, unknown> | null)?.refreshTokenEncrypted
      if (typeof encrypted === "string") {
        // decrypt throws when the token was saved under another ENCRYPTION_KEY (e.g. localhost vs a
        // Vercel preview sharing one DB); the disconnect must still go through.
        try {
          await fetch("https://oauth2.googleapis.com/revoke", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token: decrypt(encrypted) }),
          })
        } catch (err) {
          console.warn("[disconnect] Google Drive token not revoked:", (err as Error).message)
        }
      }
    }

    // Soft disconnect — drops the encrypted secrets but keeps order history
    // (GoAffProOrder / ShopifyOrder rows) intact for reconnection later.
    const config = { disconnectedAt: new Date().toISOString(), ...(shopDomain ? { shopDomain } : {}) }
    await prisma.integrationConnection.upsert({
      where: { brand_id_integration_key: { brand_id: brandId, integration_key: integrationKey } },
      create: {
        brand_id: brandId,
        integration_key: integrationKey,
        connected: false,
        connected_as: null,
        config,
      },
      update: {
        connected: false,
        connected_as: null,
        config,
      },
    })

    return NextResponse.json({ success: true })
  } catch (error: any) {
    console.error("[POST /settings/integrations/disconnect]", error)
    return NextResponse.json(
      { error: error?.message || "Failed to disconnect integration" },
      { status: 500 }
    )
  }
}
