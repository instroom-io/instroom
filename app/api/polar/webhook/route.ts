import { NextRequest, NextResponse } from "next/server"
import { applyPolarSubscription, verifyPolarWebhook } from "@/lib/polar"
import { sendGaPurchase, type PolarOrder } from "@/lib/ga-purchase"

export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (!verifyPolarWebhook(raw, req.headers)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 403 })
  }

  let event: { type?: string; timestamp?: string; data?: Parameters<typeof applyPolarSubscription>[0] }
  try {
    event = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  if (event.type === "order.paid" && event.data?.id) {
    const result = await sendGaPurchase(event.data as unknown as PolarOrder).catch((error) => {
      console.error("[polar] GA purchase failed", error)
      return "error"
    })
    console.log(`[polar] order.paid ${event.data.id}: GA ${result}`)
    return NextResponse.json({ received: true })
  }

  if (!event.type?.startsWith("subscription.") || !event.data?.id) {
    return NextResponse.json({ received: true })
  }

  try {
    const eventAt = event.timestamp ? new Date(event.timestamp) : new Date()
    const result = await applyPolarSubscription(event.data, eventAt)
    console.log(`[polar] ${event.type} ${event.data.id}: ${result}`)
    return NextResponse.json({ received: true, result })
  } catch (error) {
    console.error(`[polar] ${event.type} failed`, error)
    return NextResponse.json({ error: "Processing failed" }, { status: 500 })
  }
}
