import "server-only"
import { GA_ID } from "@/lib/analytics"
import { planForProduct } from "@/lib/polar"

type Meta = Record<string, unknown> | null | undefined

export type PolarOrder = {
  id: string
  customer_id?: string | null
  product_id?: string | null
  net_amount?: number | null
  total_amount?: number | null
  tax_amount?: number | null
  currency?: string | null
  billing_reason?: string | null
  metadata?: Meta
  subscription?: { metadata?: Meta } | null
}

const str = (v: unknown) => (typeof v === "string" && v ? v : null)

/** GA4 purchase via Measurement Protocol, joined to the buyer's visit when known. */
export async function sendGaPurchase(order: PolarOrder) {
  const secret = process.env.GA_API_SECRET
  if (!secret) return "no GA_API_SECRET"

  const meta = { ...(order.subscription?.metadata ?? {}), ...(order.metadata ?? {}) }
  const clientId = str(meta.ga_client_id) ?? `polar.${order.customer_id ?? order.id}`
  const sessionId = str(meta.ga_session_id)
  const mapped = planForProduct(order.product_id)
  const value = Number(order.net_amount ?? order.total_amount ?? 0) / 100

  const res = await fetch(
    `https://www.google-analytics.com/mp/collect?measurement_id=${GA_ID}&api_secret=${encodeURIComponent(secret)}`,
    {
      method: "POST",
      body: JSON.stringify({
        client_id: clientId,
        events: [
          {
            name: "purchase",
            params: {
              transaction_id: order.id,
              value,
              currency: (order.currency || "usd").toUpperCase(),
              tax: Number(order.tax_amount ?? 0) / 100,
              billing_reason: order.billing_reason ?? undefined,
              items: [
                {
                  item_id: mapped ? `${mapped.plan}_${mapped.cycle}` : order.product_id ?? "unknown",
                  item_name: mapped ? mapped.plan.charAt(0).toUpperCase() + mapped.plan.slice(1) : "Instroom plan",
                  item_variant: mapped?.cycle,
                  price: value,
                  quantity: 1,
                },
              ],
              ...(sessionId ? { session_id: sessionId } : {}),
              engagement_time_msec: 1,
            },
          },
        ],
      }),
    }
  )
  return res.ok ? "sent" : `GA ${res.status}`
}
