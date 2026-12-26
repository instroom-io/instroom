// POST /api/extension/lookup — the extension's "Analyze Profile".
//
// Body: { platform, handle }. Works with or without an account. Takes one
// credit, looks the profile up, and gives the credit back if that fails.
// Checking a profile this account already paid for is free.

import { NextRequest, NextResponse } from "next/server"
import { getExtensionUser, extensionUnauthorized } from "@/lib/extension-auth"
import { parseExtensionIdentity } from "@/lib/extension-influencers"
import { fetchExtensionProfile } from "@/lib/extension-lookup"
import {
  blockedStatus,
  completeLookup,
  getCreditStatus,
  refundLookup,
  reserveLookup,
  resolveCreditCaller,
  type CreditStatus,
  type Reservation,
} from "@/lib/extension-credits"
import { isDatabaseCapacityError, databaseCapacityResponse } from "@/lib/db-capacity"

export const maxDuration = 60

function limitMessage(credits: CreditStatus) {
  if (credits.tier === "anonymous") return `You've used your ${credits.limit} free credits. Sign up free to get 1,000.`
  if (credits.tier === "free") {
    return credits.action
      ? "You've used your 1,000 free credits. Upgrade to keep checking new creators."
      : "You've used your 1,000 free credits. An Instroom Solo or Team plan has no limit."
  }
  return "You've reached this month's fair-use limit. It resets on the 1st."
}

export async function POST(req: NextRequest) {
  let reservation: Reservation | null = null
  try {
    const user = await getExtensionUser(req)
    if (!user && req.headers.get("authorization")) return extensionUnauthorized()

    const body = await req.json().catch(() => null)
    const identity = parseExtensionIdentity(body?.handle, body?.platform)
    if (!identity) {
      return NextResponse.json(
        { error: "A valid Instagram or TikTok handle is required.", code: "invalid_profile" },
        { status: 400 }
      )
    }

    const caller = await resolveCreditCaller(req, user?.id ?? null)
    if (!caller.ok) {
      const credits = caller.status === 403 ? blockedStatus(caller.code) : undefined
      return NextResponse.json({ error: caller.error, code: caller.code, credits }, { status: caller.status })
    }

    reservation = await reserveLookup(caller, identity.platform, identity.handle)
    if (reservation.result === "limit_reached") {
      const credits = await getCreditStatus(caller)
      return NextResponse.json({ error: limitMessage(credits), code: "credits_exhausted", credits }, { status: 402 })
    }
    if (reservation.result === "in_progress") {
      return NextResponse.json(
        { error: "This profile is already being checked. Try again in a moment.", code: "lookup_in_progress" },
        { status: 409 }
      )
    }

    const lookup = await fetchExtensionProfile(identity.platform, identity.handle)
    if (!lookup.ok) {
      await refundLookup(reservation)
      reservation = null
      const credits = await getCreditStatus(caller)
      return NextResponse.json({ error: lookup.error, code: lookup.code, credits }, { status: lookup.status })
    }

    await completeLookup(reservation)
    reservation = null
    return NextResponse.json(
      { profile: lookup.profile, credits: await getCreditStatus(caller) },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    if (reservation) await refundLookup(reservation).catch(() => {})
    const message = error instanceof Error ? error.message : String(error)
    console.error("POST /api/extension/lookup:", message)
    if (isDatabaseCapacityError(message)) return databaseCapacityResponse()
    return NextResponse.json({ error: "Couldn't check this profile. Please try again." }, { status: 500 })
  }
}
