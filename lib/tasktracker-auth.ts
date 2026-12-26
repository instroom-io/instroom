// Authentication and response shape for app/api/tasktracker/*, the
// server-to-server API TaskTracker reads creators and approvals from.

import crypto from "crypto"
import { NextRequest, NextResponse } from "next/server"
import { isDatabaseCapacityError, databaseCapacityResponse } from "@/lib/db-capacity"

const sha256 = (value: string) => crypto.createHash("sha256").update(value, "utf8").digest()

/** The accounts whose brands TaskTracker may see (never empty), or null when the caller is not TaskTracker. */
function authorizedAccountIds(req: NextRequest): string[] | null {
  const expected = process.env.TASKTRACKER_API_KEY?.trim()
  const accountIds = (process.env.TASKTRACKER_OWNER_ID ?? "").split(",").map((id) => id.trim()).filter(Boolean)
  const provided = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1]
  if (!expected || accountIds.length === 0 || !provided) return null
  // Hashed so both sides have the same length, which timingSafeEqual requires.
  return crypto.timingSafeEqual(sha256(provided), sha256(expected)) ? accountIds : null
}

export function tasktrackerError(status: number, code: string, error: string) {
  return NextResponse.json({ error, code }, { status })
}

export const brandNotFound = () => tasktrackerError(404, "brand_not_found", "Brand not found.")
export const invalidRequest = (error: string) => tasktrackerError(400, "invalid_request", error)

/** Runs a TaskTracker route: key check first, safe errors, never cached. */
export async function tasktrackerRoute(
  req: NextRequest,
  label: string,
  handler: (accountIds: string[]) => Promise<NextResponse>
) {
  let res: NextResponse
  try {
    const accountIds = authorizedAccountIds(req)
    res = accountIds ? await handler(accountIds) : tasktrackerError(401, "unauthorized", "Unauthorized")
  } catch (err) {
    console.error(`${label}:`, err)
    res = isDatabaseCapacityError(err)
      ? databaseCapacityResponse()
      : tasktrackerError(500, "server_error", "Something went wrong. Please try again.")
  }
  res.headers.set("Cache-Control", "no-store")
  return res
}
