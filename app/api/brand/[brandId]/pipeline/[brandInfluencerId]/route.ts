// app/api/brand/[brandId]/pipeline/[brandInfluencerId]/route.ts
//
// PERFORMANCE CHANGES vs previous version:
//
//   1. Auth check uses a COUNT instead of findFirst + full object load.
//      We only need to know "does this brand belong to this user?" — a
//      COUNT(1) is faster than loading the full brand record.
//      Using prisma.brand.count() with the same OR filter.
//
//   2. update uses `select` — only returns the 4 fields we actually send
//      back to the client instead of the full BrandInfluencer row.
//
//   3. Auth check (brand.count + hasBrandCapability) and the BEFORE snapshot
//      findUnique are independent of each other, so they run concurrently
//      via Promise.all instead of three sequential round-trips.
//
//   4. The post-update notification lookup/send block is fire-and-forget —
//      it is NOT awaited in the main request path, so PATCH returns to the
//      client as soon as the update completes. Its two independent lookups
//      (influencer, brand) run in parallel via Promise.all.

import { isCurrencyCode } from "@/lib/currencies"
import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { prisma, timeStep } from "@/lib/prisma"
import { logStageMove } from "@/lib/stage-history"
import { logActivity, logApprovalChanges } from "@/lib/activity-log"
import { sendNotification } from "@/lib/notifications"
import type { NotifType } from "@/emails/notification"
import { provisionGoAffProAffiliate } from "@/lib/goaffpro-provision"
import { hasBrandCapability } from "@/lib/permissions"
import { parseDeliverableNames, applyDeliverableNames } from "@/lib/deliverables"
import {
  isCollabType, isUsageRightsPeriod, LEGACY_COLLAB, parseCollab, usageRightsLabel, usageRightsPeriodLabel, type Collab,
} from "@/lib/collab-types"
import { dealNeedsPosts, deliverablesForDeal, parseDeal, type Deal } from "@/lib/deal-posts"
import {
  derivePipelineStage,
  isTransitionAllowed,
  pipelineStatusToFields,
  transitionRefusalReason,
} from "@/lib/pipeline-transitions"
import { clearPostTrackerState } from "@/lib/post-tracker-status"


// ─── PATCH handler ────────────────────────────────────────────────────────────
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ brandId: string; brandInfluencerId: string }> }
) {
  try {
    // ── Auth ────────────────────────────────────────────────────────────────
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { brandId, brandInfluencerId } = await params

    const body = await req.json()
    const { pipelineStatus, niReason, declineNotes, collaborationType, addons, usageRights: rawUsageRights, usageRightsPeriod: rawPeriod, notes, campaignDeliverables, deal: rawDeal, agreedRate, currency: rawCurrency, commissionRate, commissionFixed } = body as {
      pipelineStatus?: string
      niReason?: string
      /** Free-text explanation, sent only with an "Others" decline. */
      declineNotes?: string
      collaborationType?: string
      /** Paid / Affiliate on top of the type (INS-038) — see lib/collab-types. */
      addons?: { paid?: unknown; affiliate?: unknown; ads?: unknown }
      /** Usage rights answered on the hand-over (INS-039): "granted" / "not_granted". */
      usageRights?: unknown
      /** "For how long?" (INS-040), only with usage rights = Yes. */
      usageRightsPeriod?: unknown
      notes?: string
      /** Deliverable names chosen on the hand-over — see lib/deliverables. */
      campaignDeliverables?: unknown
      /** Platforms + posts required by format (INS-036/042) — see lib/deal-posts. */
      deal?: unknown
      /** Flat fee (agreed rate), paid types. */
      agreedRate?: unknown
      /** ISO code of the flat fee (INS-044). */
      currency?: unknown
      /** Commission rate (%), commission types. */
      commissionRate?: unknown
      /** Or a fixed commission per sale (INS-045). */
      commissionFixed?: unknown
    }

    // Hand-over only.
    const handoffAgreedRate =
      agreedRate !== undefined && collaborationType !== undefined ? Number(agreedRate) : undefined
    if (handoffAgreedRate !== undefined && (!Number.isFinite(handoffAgreedRate) || handoffAgreedRate <= 0)) {
      return NextResponse.json({ error: "Flat fee must be a positive amount" }, { status: 400 })
    }
    const handoffCurrency =
      handoffAgreedRate !== undefined && rawCurrency !== undefined ? String(rawCurrency).toUpperCase() : undefined
    if (handoffCurrency !== undefined && !isCurrencyCode(handoffCurrency)) {
      return NextResponse.json({ error: "Invalid currency" }, { status: 400 })
    }
    const handoffFixed =
      commissionFixed !== undefined && collaborationType !== undefined ? Number(commissionFixed) : undefined
    if (handoffFixed !== undefined && (!Number.isFinite(handoffFixed) || handoffFixed <= 0)) {
      return NextResponse.json({ error: "Commission amount must be above 0" }, { status: 400 })
    }
    const handoffCommission =
      commissionRate !== undefined && collaborationType !== undefined ? Number(commissionRate) : undefined
    if (handoffCommission !== undefined && (!Number.isFinite(handoffCommission) || handoffCommission < 0 || handoffCommission > 100)) {
      return NextResponse.json({ error: "Commission rate must be between 0 and 100" }, { status: 400 })
    }

    // Only meaningful alongside a Collaboration Type (the hand-over into Post
    // Tracker). Validated up front so a bad payload never reaches the write.
    const deliverableNames =
      campaignDeliverables !== undefined && collaborationType !== undefined
        ? parseDeliverableNames(campaignDeliverables)
        : undefined
    if (deliverableNames === null) {
      return NextResponse.json({ error: "Invalid campaignDeliverables" }, { status: 400 })
    }
    // Seeding / Gifting / UGC + add-ons. An old type id (11 types) is mapped.
    let collab: Collab | undefined
    if (collaborationType !== undefined) {
      const parsed = isCollabType(collaborationType)
        ? parseCollab({ type: collaborationType, paid: addons?.paid, affiliate: addons?.affiliate, affiliateSetup: (addons as { affiliateSetup?: unknown } | undefined)?.affiliateSetup, ads: addons?.ads })
        : LEGACY_COLLAB[collaborationType]
      if (!parsed) return NextResponse.json({ error: "Invalid collaborationType" }, { status: 400 })
      collab = parsed
    }
    if (rawUsageRights !== undefined && rawUsageRights !== "granted" && rawUsageRights !== "not_granted") {
      return NextResponse.json({ error: "Invalid usageRights" }, { status: 400 })
    }
    if (rawPeriod !== undefined && !isUsageRightsPeriod(rawPeriod)) {
      return NextResponse.json({ error: "Invalid usageRightsPeriod" }, { status: 400 })
    }
    let deal: Deal | undefined
    if (rawDeal !== undefined && collab) {
      const parsed = parseDeal(rawDeal, dealNeedsPosts(collab.type))
      if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
      deal = parsed.deal
    }

    // Notes aren't a stage transition, so they use manageInfluencers (not the
    // stricter approveInfluencers gate below) and return early.
    if (notes !== undefined && pipelineStatus === undefined) {
      const [activeCount, canManage] = await Promise.all([
        prisma.brand.count({ where: { id: brandId, is_active: true } }),
        hasBrandCapability(brandId, session.user.id, "manageInfluencers"),
      ])
      if (activeCount === 0) {
        return NextResponse.json({ error: "Not found" }, { status: 403 })
      }
      if (!canManage) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 })
      }

      const notesResult = await prisma.brandInfluencer.updateMany({
        where: { id: brandInfluencerId, brand_id: brandId },
        data: { notes: typeof notes === "string" ? (notes || null) : null },
      })
      if (notesResult.count === 0) {
        return NextResponse.json({ error: "Record not found" }, { status: 404 })
      }
      return NextResponse.json({ success: true })
    }

    // Trimmed here rather than trusted from the client, and an empty or
    // whitespace-only note is stored as NULL — "the user typed nothing" and
    // "the user typed three spaces" are the same fact, and only NULL lets a
    // reader tell "no note" from "an empty note".
    const cleanDeclineNotes =
      typeof declineNotes === "string" && declineNotes.trim() ? declineNotes.trim() : null

    if (!pipelineStatus) {
      return NextResponse.json(
        { error: "pipelineStatus is required" },
        { status: 400 }
      )
    }

    // ── Access check ───────────────────────────────────────────────────────
    // Every pipeline status transition sets approval_status to "Approved" or
    // "Declined" (see pipelineStatusToFields below), so this whole action is
    // an approval decision — gated to owners and managers only. The brand
    // must also be active (owner's subscription in good standing).
    const [activeCount, canApprove, before] = await timeStep("pipeline.preflight", () => Promise.all([
      prisma.brand.count({ where: { id: brandId, is_active: true } }),
      hasBrandCapability(brandId, session.user.id, "approveInfluencers"),
      prisma.brandInfluencer.findUnique({
        where: { id: brandInfluencerId, brand_id: brandId },
        select: { contact_status: true, stage: true, product_details: true, post_url: true, approval_status: true, partner: { select: { id: true } } },
      }),
    ]))

    if (activeCount === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 403 })
    }

    if (!canApprove) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    // ── Transition check ───────────────────────────────────────────────────
    // The SAME rule the card's quick-move buttons and the Details panel's
    // stage dropdown use (lib/pipeline-transitions.ts), applied here so it
    // cannot be bypassed by any client.
    //
    // This route previously validated WHO was asking but never WHAT they were
    // asking for, so a request could set any stage from any stage. That is how
    // the Details dropdown — which listed all six stages unconditionally —
    // moved a row from "For Outreach" straight to "For Order Creation",
    // skipping the intermediate stages and the Deal Agreed collaboration-type
    // step that is supposed to cascade a row into Post Tracker.
    //
    // `before` is null only for a row that does not exist; that is left to the
    // write below, which already answers it with a 404.
    // Is this move undoing a decline? Read before the write, used below to
    // clear the decline reason that would otherwise outlive it.
    const wasDeclined =
      before !== null &&
      derivePipelineStage(before.contact_status, before.stage, before.approval_status) ===
        "Not Interested" &&
      pipelineStatus !== "Not Interested"

    if (before) {
      const currentStage = derivePipelineStage(
        before.contact_status,
        before.stage,
        before.approval_status
      )
      if (!isTransitionAllowed(currentStage, pipelineStatus)) {
        return NextResponse.json(
          {
            error: transitionRefusalReason(currentStage, pipelineStatus),
            currentStage,
          },
          { status: 409 }
        )
      }
    }

    // ── Compute DB fields from pipeline status ───────────────────────────────
    const fields = pipelineStatusToFields(pipelineStatus, collaborationType)

    // ── Merge Collaboration Type into the same product_details JSON blob
    //    that Post Tracker's own Collaboration Type dropdown writes to
    //    (product_details.campaignType) — one shared value everywhere.
    let productDetailsJson: string | undefined
    let usageRightsChange: { from: string; to: string } | null = null
    let periodChange: { from: string; to: string } | null = null
    if (collaborationType !== undefined) {
      let details: Record<string, unknown> = {}
      try { details = before?.product_details ? JSON.parse(before.product_details) : {} } catch { details = {} }
      details.collab = collab
      details.campaignType = collab!.type
      // Usage rights (INS-039): UGC is always Yes; Gifting answers on the
      // pop-up; Seeding isn't asked.
      const prevRights = typeof details.usageRights === "string" ? details.usageRights : ""
      if (collab!.type === "ugc") details.usageRights = "granted"
      else if (rawUsageRights === "granted" || rawUsageRights === "not_granted") details.usageRights = rawUsageRights
      if ((details.usageRights ?? "") !== prevRights) {
        usageRightsChange = { from: usageRightsLabel(prevRights), to: usageRightsLabel(details.usageRights) }
      }
      // How long (INS-040): only meaningful with Yes.
      if (details.usageRights === "granted" && isUsageRightsPeriod(rawPeriod) && rawPeriod !== (details.usageRightsPeriod ?? "")) {
        periodChange = { from: usageRightsPeriodLabel(details.usageRightsPeriod), to: usageRightsPeriodLabel(rawPeriod) }
        if (rawPeriod) details.usageRightsPeriod = rawPeriod
        else delete details.usageRightsPeriod
      }
      // Campaign deliverables live in the same blob, in the array Post Tracker
      // and the Paid Collaboration editor already read (paidCollab.deliverables).
      // A deal sets one deliverable per required post; it replaces the
      // older free-text deliverable names.
      if (deal) {
        const paidCollab = (details.paidCollab ?? {}) as Record<string, unknown>
        details.deal = deal
        details.paidCollab = { ...paidCollab, deliverables: deliverablesForDeal(paidCollab.deliverables, deal, before?.post_url) }
      } else if (deliverableNames) {
        const paidCollab = (details.paidCollab ?? {}) as Record<string, unknown>
        details.paidCollab = { ...paidCollab, deliverables: applyDeliverableNames(paidCollab.deliverables, deliverableNames) }
      }
      // Partners: saved on the partner record below.
      if (handoffCommission !== undefined && !before?.partner) details.commissionRate = handoffCommission
      // A fixed amount per sale replaces the % (INS-045); a % clears it.
      if (handoffFixed !== undefined) { details.commission = { type: "fixed", amount: handoffFixed }; delete details.commissionRate }
      else if (handoffCommission !== undefined) delete details.commission
      productDetailsJson = JSON.stringify(details)
    }

    // Pre-order stages (1–4) take the row out of Post Tracker.
    const postTrackerReset =
      fields.stage >= 1 && fields.stage <= 4
        ? clearPostTrackerState(productDetailsJson ?? before?.product_details)
        : null

    // ── Write ────────────────────────────────────────────────────────────────
    // updateMany, not update({ select }).
    //
    // MEASURED against this deployment's database (median of 5, ~317ms baseline
    // round trip to the shared host):
    //
    //   raw SQL UPDATE .................  412ms   (1 round trip)
    //   prisma.updateMany ..............  1430ms
    //   prisma.update({ select }) ......  1839ms  (~5.8 round trips)
    //
    // `update` wraps itself in an implicit transaction and then reads the row
    // back: BEGIN, UPDATE, SELECT, COMMIT. On a remote database that is four
    // round trips instead of one — and on MyISAM (which every table here uses)
    // the transaction does nothing whatsoever, because MyISAM is not
    // transactional. So the read-back and the transaction were ~1.4s of pure
    // protocol overhead on the critical path of every card move.
    //
    // Nothing is lost: `fields` below is what was just written, the row's
    // existence was already established by the preflight above, and the client
    // reads this body only on failure (hooks/usePipelineData.ts).
    const writeResult = await timeStep("pipeline.write", () => prisma.brandInfluencer.updateMany({
      where: {
        id:       brandInfluencerId,
        brand_id: brandId, // scoped to brand — prevents cross-brand updates
      },
      data: {
        contact_status:  fields.contact_status,
        stage:           fields.stage,
        approval_status: fields.approval_status,
        ...(productDetailsJson !== undefined ? { product_details: productDetailsJson } : {}),
        ...(handoffAgreedRate !== undefined ? { agreed_rate: handoffAgreedRate } : {}),
        ...(handoffCurrency !== undefined ? { currency: handoffCurrency } : {}),
        ...(postTrackerReset ?? {}),
        // Only write approval_notes for NI moves — don't overwrite on others.
        //
        // decline_notes is written on the SAME branch, and unconditionally
        // within it, so moving a row to Not Interested a second time with a
        // predefined reason clears a stale "Others" explanation rather than
        // leaving prose attached to a reason that no longer mentions it.
        //
        // The reason itself stays alone in approval_notes: Analytics matches
        // that column exactly against the reason list, so appending the note
        // would drop the row out of the breakdown.
        //
        // Reopening a declined row CLEARS both. A row moved out of Not
        // Interested is no longer declined — approval_status above is already
        // rewritten to "Approved" — so leaving the reason behind would keep a
        // stale "Fee too low / unpaid" pill on the card and keep counting the
        // influencer in Analytics' decline breakdown after the decline was
        // undone. Only that ONE direction clears them; every other move still
        // leaves the columns untouched, as before.
        ...(pipelineStatus === "Not Interested"
          ? {
              approval_notes: niReason || "Not interested",
              decline_notes:  cleanDeclineNotes,
            }
          : wasDeclined
            ? { approval_notes: null, decline_notes: null }
            : {}),
      },
    }))

    // update() threw P2025 for a missing row and the catch below turned that
    // into a 404. updateMany reports a count instead, so the same answer is
    // produced here rather than by an exception.
    if (writeResult.count === 0) {
      return NextResponse.json({ error: "Record not found" }, { status: 404 })
    }

    if (before) {
      await logApprovalChanges({
        brandId,
        userId: session.user.id,
        changes: [{ id: brandInfluencerId, from: before.approval_status }],
        to: fields.approval_status,
        notes: pipelineStatus === "Not Interested" ? niReason || "Not interested" : null,
      })
    }

    // Every usage rights change is in History (INS-039).
    if (usageRightsChange) {
      logActivity({
        brandId, userId: session.user.id, action: "influencer.usage_rights_changed",
        entityType: "brand_influencer", entityId: brandInfluencerId, details: usageRightsChange,
      }).catch(console.error)
    }
    if (periodChange) {
      logActivity({
        brandId, userId: session.user.id, action: "influencer.usage_rights_period_changed",
        entityType: "brand_influencer", entityId: brandInfluencerId, details: periodChange,
      }).catch(console.error)
    }

    if (handoffCommission !== undefined && before?.partner) {
      await prisma.brandPartner.update({ where: { id: before.partner.id }, data: { default_commission: handoffCommission } })
    }

    // The same shape update({ select }) returned, built from what was written.
    const updated = {
      id:              brandInfluencerId,
      contact_status:  fields.contact_status,
      stage:           fields.stage,
      approval_status: fields.approval_status,
    }

    // ── Provision GoAffPro affiliate on first transition into Deal Agreed or
    //    beyond — guarded so it only fires once, whether the row lands on
    //    stage 4 (legacy path) or jumps straight to stage 5 (new cascade).
    if (before && before.stage < 4 && fields.stage >= 4) {
      provisionGoAffProAffiliate({ brandId, brandInfluencerId }).then((result) => {
        if (!result.success && !result.skipped) {
          console.error("GoAffPro provisioning failed:", result.reason)
        }
      }).catch(console.error)
    }

    // ── Log activity (non-blocking) ─────────────────────────────────────────
    // Through logStageMove: moves within 10s merge, a move back is dropped.
    if (before && before.contact_status !== fields.contact_status) {
      logStageMove({
        brandId,
        userId: session.user.id,
        action: "pipeline.status_changed",
        entityId: brandInfluencerId,
        from: before.contact_status,
        to: fields.contact_status,
        details: {
          ...(pipelineStatus === "Not Interested" && niReason ? { ni_reason: niReason } : {}),
          ...(pipelineStatus === "Not Interested" && cleanDeclineNotes
            ? { decline_notes: cleanDeclineNotes }
            : {}),
        },
      }).catch(console.error)
    }

    // ── Send notification ───────────────────────────────────────────────────
    // Non-blocking: notify all brand members in background (fire-and-forget,
    // same pattern as logActivity/provisionGoAffProAffiliate above — do not
    // await this, so PATCH returns to the client immediately).
    ;(async () => {
      const brandInfluencerFull = await prisma.brandInfluencer.findUnique({
        where: { id: brandInfluencerId },
        select: { influencer_id: true },
      })

      if (brandInfluencerFull) {
        const [influencer, brand] = await Promise.all([
          prisma.influencer.findUnique({
            where: { id: brandInfluencerFull.influencer_id },
            select: { full_name: true, handle: true },
          }),
          prisma.brand.findUnique({
            where: { id: brandId },
            select: { slug: true },
          }),
        ])

        const influencerName = influencer?.full_name || influencer?.handle || "Influencer"
        const appUrl = process.env.NEXTAUTH_URL ?? ""
        const actionUrl = brand ? `${appUrl}/dashboard/${brand.slug}/influencers/${brandInfluencerId}` : undefined

        // Determine notification type and message based on pipeline status
        let notifType: NotifType = "stage_change"
        let title: string
        let message: string

        if (pipelineStatus === "Deal Agreed") {
          notifType = "deal_agreed"
          title = `Deal agreed with ${influencerName}`
          message = `${influencerName} has confirmed the collaboration!`
        } else {
          title = `Pipeline update: ${influencerName}`
          message = `${influencerName}'s status has been updated to "${pipelineStatus}".`
        }

        // Send to all brand members
        const members = await prisma.brandMember.findMany({
          where: { brand_id: brandId },
          select: { user_id: true },
        })

        await Promise.allSettled(
          members.map(({ user_id }) =>
            sendNotification({
              userId: user_id,
              type: notifType,
              title,
              message,
              actionUrl,
            })
          )
        )
      }
    })().catch((err) => {
      console.error("❌ Notification setup failed:", err)
    })

    return NextResponse.json({
      success: true,
      data: { ...updated, collabType: collab?.type ?? collaborationType, ...(collab ? { collab } : {}) },
    })

  } catch (error: unknown) {
    const e = error as { code?: string; message?: string }
    console.error("PATCH pipeline error:", e?.code, e?.message)

    if (e?.code === "P2025") {
      return NextResponse.json({ error: "Record not found" }, { status: 404 })
    }

    return NextResponse.json(
      { error: "Failed to update status", detail: e?.message },
      { status: 500 }
    )
  }
}