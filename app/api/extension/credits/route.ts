// GET /api/extension/credits — the extension's credit counter.
// With a bearer token: the account's credits. Without: this install's trial.

import { NextRequest, NextResponse } from "next/server"
import { getExtensionUser, extensionUnauthorized } from "@/lib/extension-auth"
import { blockedStatus, getCreditStatus, resolveCreditCaller } from "@/lib/extension-credits"
import { isDatabaseCapacityError, databaseCapacityResponse } from "@/lib/db-capacity"

export async function GET(req: NextRequest) {
  try {
    const user = await getExtensionUser(req)
    if (!user && req.headers.get("authorization")) return extensionUnauthorized()

    const caller = await resolveCreditCaller(req, user?.id ?? null)
    if (!caller.ok && caller.status === 400) {
      return NextResponse.json({ error: caller.error, code: caller.code }, { status: 400 })
    }
    const credits = caller.ok ? await getCreditStatus(caller) : blockedStatus(caller.code)
    return NextResponse.json({ credits }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("GET /api/extension/credits:", message)
    if (isDatabaseCapacityError(message)) return databaseCapacityResponse()
    return NextResponse.json({ error: "Couldn't load your credits." }, { status: 500 })
  }
}
