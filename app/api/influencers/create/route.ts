import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { canAddInfluencer } from "@/lib/subscription-limits"
import { newDraftHandle } from "@/lib/influencer-draft"
import { findOrCreateInfluencer, linkInfluencerToBrand } from "@/lib/influencers/add-to-workspace"
import { normalizeInfluencerIdentity } from "@/lib/influencer-draft"
import { isDatabaseCapacityError, databaseCapacityResponse } from "@/lib/db-capacity"

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const data = await req.json()

    // ── Draft rows ──────────────────────────────────────────────────────────
    // A blank row the user just added in the Influencer List. Persisted right
    // away so it survives a refresh, but it is not an influencer yet:
    //
    //   * it carries a generated unique handle, so it cannot collide with
    //     another draft or with a real handle on @@unique([handle, platform]);
    //   * `is_draft` keeps it out of plan limits, analytics, Pipeline,
    //     approvals, admin metrics, exports and the influencer picker;
    //   * canAddInfluencer is deliberately NOT consulted — a blank row must not
    //     consume a paid slot. The limit is enforced when the row is promoted
    //     to a real influencer, which is where an influencer is actually added.
    //
    // Nothing else about this route changes: a request without `draft` still
    // requires a handle and a platform exactly as before.
    if (data.draft) {
      if (!data.brandId) {
        return NextResponse.json({ error: "brandId is required for a draft" }, { status: 400 })
      }

      const brand = await prisma.brand.findUnique({ where: { id: data.brandId } })
      if (!brand) {
        return NextResponse.json({ error: "Workspace not found" }, { status: 404 })
      }
      // Same gate the brand's own influencer routes apply: owner or member.
      const isOwner = brand.owner_id === session.user.id
      const isMember = isOwner
        ? true
        : !!(await prisma.brandMember.findFirst({
            where: { brand_id: data.brandId, user_id: session.user.id },
          }))
      if (!isMember) {
        return NextResponse.json({ error: "Access denied" }, { status: 403 })
      }

      const draft = await prisma.influencer.create({
        data: { handle: newDraftHandle(), platform: "", is_draft: true },
      })
      await prisma.brandInfluencer.create({
        data: {
          brand_id: data.brandId,
          influencer_id: draft.id,
          contact_status: "not_contacted",
          stage: 1,
        },
      })

      // Returned with a BLANK handle: the placeholder is an implementation
      // detail of the unique index and must never reach the sheet.
      return NextResponse.json({ ...draft, handle: "", is_draft: true }, { status: 201 })
    }

    if (!data.handle || !data.platform) {
      return NextResponse.json(
        { error: "handle and platform are required" },
        { status: 400 }
      )
    }

    // One shared normalizer, so the identity this stores is byte-identical to
    // the one the promote path and the find route look up. This used to omit the
    // "@" strip, so "@nike" was stored as a different influencer from "nike".
    const { handle, platform } = normalizeInfluencerIdentity(data.handle, data.platform)

    if (data.brandId) {
      const limitCheck = await canAddInfluencer(session.user.id, data.brandId)
      if (!limitCheck.allowed) {
        return NextResponse.json(
          {
            error: limitCheck.message || "Influencer limit reached",
            requiresSubscription: limitCheck.requiresSubscription ?? false,
            current: limitCheck.current,
            max: limitCheck.max,
            subscriptionStatus: limitCheck.subscriptionStatus,
          },
          { status: 403 }
        )
      }
    }

    // Shared with the Chrome extension's add — see lib/influencers/add-to-workspace.
    // An existing influencer is reused untouched (no stats refresh) here, as
    // the manual add always has.
    const { influencer, isNew } = await findOrCreateInfluencer({ ...data, handle, platform })

    if (data.brandId) {
      try {
        // Upserted on (brand_id, influencer_id): re-adding is a no-op that keeps
        // the existing stage, status and notes; only a new membership logs
        // "influencer.added" and fills Sourced By.
        await linkInfluencerToBrand({
          brandId: data.brandId,
          influencerId: influencer.id,
          userId: session.user.id,
          method: data.method ?? "manual",
          handle,
          platform,
          isNewGlobal: isNew,
        })
      } catch (brandLinkError) {
        console.error(
          `Failed to link influencer ${influencer.id} to brand ${data.brandId}:`,
          brandLinkError
        )
        return NextResponse.json(
          { ...influencer, warning: "Influencer created/reused but brand linking failed." },
          { status: 201 }
        )
      }
    }

    return NextResponse.json({ ...influencer, reused: !isNew }, { status: 201 })
  } catch (error) {
    const e = error as { code?: string; message?: string }
    // The CODE and message, not just the object — "Failed to create influencer"
    // told nobody anything, and the actual cause of a burst failure (P2028 /
    // P2024, the connection pool refusing another transaction) was invisible in
    // the log as well as in the response.
    console.error("Error in POST /api/influencers/create:", e?.code, e?.message)

    // Running out of connections is a CAPACITY problem, not a broken request:
    // it clears on its own and the same call succeeds a moment later. Reported
    // as a retryable 503 so the client can tell "try again" from "this will
    // never work" — the same treatment the read routes already give it.
    //
    //   P2024  timed out fetching a connection from the pool
    //   P2028  unable to START a transaction in the given time — what a burst
    //          of concurrent creates actually hits, since each one opens a
    //          transaction against connection_limit=3
    if (e?.code === "P2024" || e?.code === "P2028" || isDatabaseCapacityError(e?.message ?? "")) {
      return databaseCapacityResponse()
    }

    return NextResponse.json({ error: "Failed to create influencer" }, { status: 500 })
  }
}