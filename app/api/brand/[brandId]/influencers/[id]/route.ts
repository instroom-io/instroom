import { prisma, withUtf8mb4 } from "@/lib/prisma"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { logActivity } from "@/lib/activity-log"
import { logStageMove } from "@/lib/stage-history"
import { provisionGoAffProAffiliate } from "@/lib/goaffpro-provision"
import { canMoveToStage, hasBrandCapability } from "@/lib/permissions"
import { persistAvatarUrl } from "@/lib/avatar-storage.mjs"
import { canAddInfluencer } from "@/lib/subscription-limits"
import { isDatabaseCapacityError, databaseCapacityResponse } from "@/lib/db-capacity"
import { publicHandle } from "@/lib/influencer-draft"
import { normalizeInfluencerIdentity } from "@/lib/influencer-draft"
import { derivePipelineStage } from "@/lib/pipeline-transitions"
import { replaceCustomValues } from "@/lib/custom-fields"
import { addedByUserId } from "@/lib/researcher-code"
import { contactStatusNeedsApproval } from "@/lib/role-capabilities"
import { NextRequest, NextResponse } from "next/server"

// Must cover every contact_status the app writes anywhere, because an unknown
// value here is silently rewritten to "not_contacted". "pending" is written by
// the Pipeline (For Outreach) and "for_order_creation" by the Pipeline and Post
// Tracker (stages 5-8), so leaving them out meant editing any field of such a
// row in the Influencer List knocked it out of the Post Tracker.
const VALID_CONTACT_STATUSES = new Set([
  "not_contacted", "pending", "contacted", "interested", "agreed",
  "not_interested", "responded", "replied", "email_error",
  "no_response", "paid_collab", "negotiating", "for_order_creation",
])
const VALID_APPROVAL_STATUSES = new Set(["Pending", "Approved", "Declined"])

/** Draft became a real influencer: log the add once. */
async function recordAdded(brandId: string, brandInfluencerId: string, userId: string, handle: string, platform: string) {
  if (!(await addedByUserId(brandId, brandInfluencerId))) {
    await logActivity({
      brandId,
      userId,
      action: "influencer.added",
      entityType: "brand_influencer",
      entityId: brandInfluencerId,
      details: { method: "manual", handle, platform },
    }).catch(console.error)
  }
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ brandId: string; id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { brandId, id } = await params
    // Also refuses non-members. The Influencers List, the only caller, is
    // read-only without this right.
    if (!(await hasBrandCapability(brandId, session.user.id, "manageInfluencers"))) {
      return NextResponse.json({ error: "You don't have permission to add or edit influencers in this workspace." }, { status: 403 })
    }

    const data = await req.json()

    // Snapshot BEFORE state for change tracking
    const before = await prisma.brandInfluencer.findUnique({
      where: { brand_id_influencer_id: { brand_id: brandId, influencer_id: id } },
      select: { id: true, contact_status: true, stage: true, approval_status: true },
    })

    // Rows are saved whole; only a changed approval needs the permission.
    if (
      data.approval_status !== undefined &&
      data.approval_status !== (before?.approval_status ?? "Pending")
    ) {
      const canApprove = await hasBrandCapability(brandId, session.user.id, "approveInfluencers")
      if (!canApprove) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 })
      }
    }

    if (!(await canMoveToStage(brandId, session.user.id, data.stage, before?.stage))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const contactStatus =
      data.contact_status === undefined || VALID_CONTACT_STATUSES.has(data.contact_status)
        ? data.contact_status
        : "not_contacted"
    if (
      contactStatus !== undefined &&
      contactStatusNeedsApproval(contactStatus, before?.contact_status) &&
      !(await hasBrandCapability(brandId, session.user.id, "approveInfluencers"))
    ) {
      return NextResponse.json(
        { error: "You don't have permission to change this influencer's status. If it changed recently, refresh and try again." },
        { status: 403 }
      )
    }

    // Once outreach has started, declining is the Pipeline's Not Interested.
    if (
      data.approval_status === "Declined" &&
      before?.approval_status === "Approved" &&
      derivePipelineStage(before.contact_status, before.stage, before.approval_status) !== "For Outreach"
    ) {
      return NextResponse.json(
        { error: "Outreach has already started for this influencer. Mark them Not Interested on the Pipeline instead." },
        { status: 409 }
      )
    }

    const inf: any = {}

    // ── Promoting a draft ───────────────────────────────────────────────────
    // A draft is the blank row the user added; typing a handle into it makes it
    // a real influencer. That must UPDATE this row rather than create another,
    // so the row keeps its id, its position and everything already typed into
    // it — which is why handle/platform are accepted here at all. They are
    // accepted ONLY for a draft: a real influencer's handle is still immutable
    // through this route, exactly as before.
    const current = await prisma.influencer.findUnique({
      where: { id },
      select: { is_draft: true, handle: true, platform: true },
    })

    // A genuinely unknown influencer is still a 404. Checked explicitly because
    // the membership write below is an upsert: without this, an id that exists
    // nowhere would have a BrandInfluencer row created pointing at nothing.
    // "Exists globally but not on this brand" is the case the upsert is for —
    // that one is a valid reuse, not a missing record.
    if (!current) {
      return NextResponse.json(
        { error: "This influencer no longer exists. Try refreshing." },
        { status: 404 }
      )
    }
    // Normalized through the shared helper: this path lower-cased the platform
    // but NOT the handle, so promoting "Nike" stored a record that a later
    // lookup for "nike" could not find — a second copy of the same influencer.
    const promoting = normalizeInfluencerIdentity(
      typeof data.handle === "string" ? data.handle : "",
      typeof data.platform === "string" ? data.platform : ""
    )
    // ── Handle/platform edited on a saved influencer ─────────────────────────
    // The shared record is never renamed (other brands use it). Only this
    // brand's row is pointed at the record for the new identity, reused or
    // created, and the old record is removed once no brand uses it.
    const stored = normalizeInfluencerIdentity(current.handle, current.platform ?? "")
    const target = {
      handle: promoting.handle || stored.handle,
      platform: promoting.platform || stored.platform,
    }
    if (!current.is_draft && (target.handle !== stored.handle || target.platform !== stored.platform)) {
      const profileSelect = {
        id: true, handle: true, platform: true, full_name: true, email: true, gender: true,
        social_link: true, bio: true, profile_image_url: true, follower_count: true,
        engagement_rate: true, avg_likes: true, avg_comments: true, avg_views: true,
        niche: true, location: true,
      } as const
      const existing = await prisma.influencer.findUnique({
        where: { handle_platform: target },
        select: profileSelect,
      })
      const onBrand = (influencerId: string) =>
        prisma.brandInfluencer.findUnique({
          where: { brand_id_influencer_id: { brand_id: brandId, influencer_id: influencerId } },
          select: { id: true },
        })
      const row = await onBrand(id)

      if (!row) {
        // A late save for a row that has already switched: nothing to do.
        if (existing && (await onBrand(existing.id))) {
          return NextResponse.json({ success: true, code: "IDENTITY_SWITCHED", id: existing.id, influencer: existing })
        }
        return NextResponse.json({ error: "Not found" }, { status: 404 })
      }
      if (existing && (await onBrand(existing.id))) {
        return NextResponse.json(
          { error: `@${target.handle} is already in your list`, code: "DUPLICATE_IN_BRAND", id: existing.id },
          { status: 409 }
        )
      }

      const next = existing ?? await prisma.influencer.create({
        data: {
          handle: target.handle,
          platform: target.platform,
          social_link: typeof data.social_link === "string" && data.social_link ? data.social_link : null,
        },
        select: profileSelect,
      })
      await prisma.$transaction([
        prisma.brandInfluencer.update({ where: { id: row.id }, data: { influencer_id: next.id } }),
        prisma.brandPartner.updateMany({ where: { brand_influencer_id: row.id }, data: { influencer_id: next.id } }),
      ])
      if ((await prisma.brandInfluencer.count({ where: { influencer_id: id } })) === 0) {
        await prisma.influencer.deleteMany({ where: { id, brandPartners: { none: {} } } })
      }

      await logActivity({
        brandId,
        userId: session.user.id,
        action: "influencer.identity_changed",
        entityType: "brand_influencer",
        entityId: row.id,
        details: { from: `${stored.handle}@${stored.platform}`, to: `${target.handle}@${target.platform}`, reused: !!existing },
      })

      return NextResponse.json({
        success: true,
        code: "IDENTITY_SWITCHED",
        id: next.id,
        reused: !!existing,
        influencer: { ...next, engagement_rate: Number(next.engagement_rate) },
      })
    }
    const promotingHandle = current?.is_draft ? promoting.handle : ""
    const promotingPlatform = current?.is_draft ? promoting.platform : ""
    let promotedNow = false

    // This is the moment an influencer is actually added to the brand, so it is
    // the moment the plan limit applies: a draft being promoted (a blank draft
    // never consumed a slot), or a creator with no row here, which the
    // membership upsert below would create.
    if (current.is_draft ? promotingHandle && promotingPlatform : !before) {
      const limitCheck = await canAddInfluencer(session.user.id, brandId)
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

    if (promotingHandle && promotingPlatform) {
      // ── Global existence is NOT brand existence ─────────────────────────
      // The Influencer table is global and shared: the same person can be on
      // several brands' lists. So a global match is the NORMAL case — it means
      // "reuse this record", not "reject this request".
      //
      // This used to return 409 "This influencer already exists" for any global
      // match, which meant a brand-new brand with an empty list could not add an
      // influencer that any other brand had ever added. The two questions are
      // now asked separately:
      //
      //   global match  -> reuse it: link THIS brand to the existing record and
      //                    discard the draft row that was standing in for it
      //   brand match   -> a real duplicate: the influencer is already on this
      //                    brand's list, so it is reported and nothing changes
      //
      // Identity is handle+platform throughout (never handle alone), so the same
      // handle on a different platform is a different influencer and is allowed.
      const existing = await prisma.influencer.findUnique({
        where: { handle_platform: { handle: promotingHandle, platform: promotingPlatform } },
        select: { id: true },
      })

      if (existing && existing.id !== id) {
        // Is the EXISTING influencer already on this brand's list?
        const alreadyOnBrand = await prisma.brandInfluencer.findUnique({
          where: {
            brand_id_influencer_id: { brand_id: brandId, influencer_id: existing.id },
          },
          select: { id: true },
        })

        if (alreadyOnBrand) {
          // A genuine duplicate within this brand. The submitted handle is left
          // exactly as it is — nothing is nulled or overwritten — and the client
          // drops the draft row it was typing into, keeping the row that is
          // already there.
          return NextResponse.json(
            {
              error: "This influencer is already in your list",
              code: "DUPLICATE_IN_BRAND",
              id: existing.id,
            },
            { status: 409 }
          )
        }

        // Global reuse: link the existing record to this brand, moving the draft
        // row's own membership over rather than creating a second one. The
        // draft's placeholder Influencer is then removed — it never represented
        // a real person, and leaving it behind would strand a blank row.
        await prisma.$transaction([
          prisma.brandInfluencer.updateMany({
            where: { brand_id: brandId, influencer_id: id },
            data: { influencer_id: existing.id },
          }),
          prisma.influencer.deleteMany({ where: { id, is_draft: true } }),
        ])
        if (before) await recordAdded(brandId, before.id, session.user.id, promotingHandle, promotingPlatform)

        return NextResponse.json({
          success: true,
          code: "LINKED_EXISTING",
          // The id the row must now use, so the sheet points at the reused
          // record instead of the discarded draft.
          id: existing.id,
          reused: true,
        })
      }

      inf.handle = promotingHandle
      inf.platform = promotingPlatform
      inf.is_draft = false
      promotedNow = true
    }

    if (data.full_name !== undefined) inf.full_name = data.full_name || null
    // Stores ANY contact detail the user entered, not only addresses.
    //
    // The `includes("@")` test nulled everything else, so a DM link, a bare
    // social handle and a phone number were all discarded on save even though
    // the sheet showed them. This column is the app's general contact field —
    // the importer maps an "email address/handlename" column into it — so the
    // only thing worth rejecting is an empty value.
    //
    // Whether a contact is UNIQUE is a separate question, answered by
    // isUniqueContact during duplicate detection; it does not decide storage.
    if (data.email !== undefined)
      inf.email = typeof data.email === "string" && data.email.trim() ? data.email.trim() : null
    if (data.gender !== undefined) inf.gender = data.gender || null
    if (data.niche !== undefined) inf.niche = data.niche || null
    if (data.location !== undefined) inf.location = data.location || null
    if (data.bio !== undefined) inf.bio = data.bio || null
    // The avatar is STORED, not linked. An Instagram/TikTok URL expires, so
    // this used to drop it (null) and the avatar vanished. It is now mirrored
    // into Cloudinary and the permanent URL is what gets written — see
    // lib/avatar-storage. A URL already stored there is returned as-is, so an
    // ordinary save does not re-upload anything.
    if (data.profile_image_url !== undefined) {
      if (!data.profile_image_url) {
        inf.profile_image_url = null
      } else {
        const stored = await persistAvatarUrl(data.profile_image_url, id)
        // null = the download or upload failed. Leave the stored avatar alone
        // rather than replacing a working one with nothing.
        if (stored) inf.profile_image_url = stored
      }
    }
    if (data.social_link !== undefined) inf.social_link = data.social_link || null
    if (data.follower_count !== undefined)
      inf.follower_count = parseInt(String(data.follower_count)) || 0
    if (data.engagement_rate !== undefined)
      inf.engagement_rate = parseFloat(String(data.engagement_rate)) || 0
    if (data.avg_likes !== undefined) inf.avg_likes = parseInt(String(data.avg_likes)) || 0
    if (data.avg_comments !== undefined)
      inf.avg_comments = parseInt(String(data.avg_comments)) || 0
    if (data.avg_views !== undefined) inf.avg_views = parseInt(String(data.avg_views)) || 0

    const bi: any = {}
    if (contactStatus !== undefined) bi.contact_status = contactStatus
    // 0 = Not Interested, 1-5 = pipeline columns, 6-8 = Post Tracker stages
    // (lib/post-tracker-status.ts). Clamping at 5 demoted a Delivered/Posted row
    // to For Order Creation whenever it was saved from the Influencer List.
    // `|| 1` promoted stage 0 — Not Interested — to 1, so a decline saved from
    // the Influencer List landed the row back in For Outreach instead of the
    // Pipeline's Not Interested column. Only an unparseable stage defaults.
    // Upper bound is 9, not 8: Post Tracker's "Issues" column stores stage 9
    // (see mapClosedToPipelineFields). Clamping at 8 silently demoted such a
    // row to Posted whenever it was saved from the Influencer List — the same
    // class of bug the Delivered/Posted note above describes, one stage higher.
    if (data.stage !== undefined) {
      const parsedStage = parseInt(String(data.stage))
      bi.stage = Math.max(0, Math.min(9, Number.isFinite(parsedStage) ? parsedStage : 1))
    }
    if (data.agreed_rate !== undefined)
      bi.agreed_rate = data.agreed_rate ? parseFloat(String(data.agreed_rate)) : null
    if (data.notes !== undefined) bi.notes = data.notes || null
    if (data.approval_status !== undefined)
      bi.approval_status = VALID_APPROVAL_STATUSES.has(data.approval_status)
        ? data.approval_status
        : null
    if (data.approval_notes !== undefined) bi.approval_notes = data.approval_notes || null
    // Free-text explanation for an "Others" decline. Kept separate from
    // approval_notes, which Analytics matches exactly against the reason list.
    // Empty or whitespace-only stores as NULL — "nothing typed" and "spaces
    // typed" are the same fact, and only NULL distinguishes "no note".
    if (data.decline_notes !== undefined)
      bi.decline_notes = typeof data.decline_notes === "string" && data.decline_notes.trim()
        ? data.decline_notes.trim()
        : null
    if (data.transferred_date !== undefined)
      bi.transferred_date = data.transferred_date ? new Date(data.transferred_date) : null

    // ── Writes go through withUtf8mb4 ───────────────────────────────────────
    // `bio` is @db.Text and its content comes from Instagram, so it routinely
    // contains emoji. This host forces `SET NAMES utf8` (= utf8mb3) on every new
    // connection via init_connect, and MySQL then refuses to convert a 4-byte
    // parameter into the utf8mb4_unicode_ci column:
    //
    //   Error 3988: Conversion from collation utf8mb3_general_ci into
    //               utf8mb4_unicode_ci impossible for parameter
    //
    // Verified against this deployment: an ASCII bio saves, the same bio with an
    // emoji fails, and the same write inside withUtf8mb4 succeeds. Unhandled,
    // that surfaced as an HTTP 500 and the edit was silently never persisted.
    //
    // withUtf8mb4 is the existing helper for exactly this (lib/prisma.ts) — it
    // pins ONE connection so the `SET NAMES utf8mb4` and the write provably
    // share a session. Both writes therefore run sequentially on `tx`, not in
    // parallel on the global client: a statement issued on `prisma` in here
    // would take a different pooled connection and land back on utf8mb3.
    //
    // Nothing is sanitised, stripped or re-encoded — the bio is stored exactly
    // as received.
    let savedInf: {
      handle: string
      platform: string
      email: string | null
      profile_image_url: string | null
    } | null = null
    // Read back rather than echoed, so the client trusts what the DB stored.
    let savedBi: { approval_status: string | null; transferred_date: Date | null } | null = null

    // Only a 4-BYTE UTF-8 character needs the utf8mb4 session, and only those
    // fail: verified against this deployment, "\u2728" and "\u2615" save on the
    // plain path because they are 3-byte, while "\u{1F60A}" is 4-byte and raises
    // MySQL 3988. So the test is "is there a code point above the BMP", which is
    // what the /u surrogate-pair-aware range below matches.
    //
    // Worth branching on: withUtf8mb4 is an interactive transaction plus a
    // SET NAMES, i.e. two extra round trips, and a bare `SELECT 1` against this
    // remote shared host costs ~317ms (see lib/prisma.ts). Wrapping every save
    // made the ordinary ASCII edit about three times slower than it needs to be
    // for a problem it does not have.
    const needsUtf8mb4 = /[\u{10000}-\u{10FFFF}]/u.test(JSON.stringify(inf))

    // Called with EITHER withUtf8mb4's plain transaction client (the tx
    // branch below) OR the real `prisma` export directly (the fast path) —
    // the latter is Accelerate-extended (see lib/prisma.ts) and structurally
    // different (extra cacheStrategy option on every method), so this must
    // accept both rather than just the shape withUtf8mb4's callback expects.
    type WriteClient = Parameters<Parameters<typeof withUtf8mb4>[0]>[0] | typeof prisma

    const runInfluencerUpdate = (client: WriteClient) =>
      client.influencer.update({
        where: { id },
        data: inf,
        // email and profile_image_url are read back because the route NORMALISES
        // them (an address without "@" and an expiring CDN url both become null).
        // The client needs what was stored, not what it sent.
        select: { handle: true, platform: true, email: true, profile_image_url: true },
      })

    // upsert, not update: an influencer REUSED from the global table can exist
    // globally while this brand has no membership row for it yet. `update` threw
    // P2025 there, which this route reported as 404 "Not found" — telling the
    // user an influencer they can see does not exist, purely because it was
    // first added by another brand. Creating the missing membership is what the
    // create route already does for the same situation (brandInfluencer.upsert).
    //
    // `update: bi` keeps every existing membership's stage, status and history
    // exactly as before — only a brand that genuinely had no row gets a new one,
    // with the same defaults the create route uses.
    const runBrandInfluencerUpdate = (client: WriteClient) =>
      client.brandInfluencer.upsert({
        where: { brand_id_influencer_id: { brand_id: brandId, influencer_id: id } },
        create: {
          brand_id: brandId,
          influencer_id: id,
          contact_status: "not_contacted",
          stage: 1,
          ...bi,
        },
        update: bi,
        select: { approval_status: true, transferred_date: true },
      })

    if (Object.keys(inf).length > 0 || Object.keys(bi).length > 0) {
      if (needsUtf8mb4) {
        // One pinned connection, so the SET NAMES and the write provably share a
        // session — statements must go through `tx`, never the global client.
        await withUtf8mb4(async (tx) => {
          if (Object.keys(inf).length > 0) savedInf = await runInfluencerUpdate(tx)
          if (Object.keys(bi).length > 0) savedBi = await runBrandInfluencerUpdate(tx)
        })
      } else {
        // Fast path: no transaction. The two writes are independent but run one
        // after the other, not together: DATABASE_URL caps this deployment at
        // connection_limit=3, and this is the route every autosave goes
        // through, so a second concurrent connection per save was enough to
        // exhaust the pool under normal editing (P2037/P2024).
        if (Object.keys(inf).length > 0) savedInf = await runInfluencerUpdate(prisma)
        if (Object.keys(bi).length > 0) savedBi = await runBrandInfluencerUpdate(prisma)
      }
    }
    if (!savedInf) {
      savedInf = await prisma.influencer.findUnique({
        where: { id },
        select: { handle: true, platform: true, email: true, profile_image_url: true },
      })
    }

    // A promoted draft, or a membership the upsert above just created. Runs before
    // the custom values: if those fail, a retry no longer looks like an add.
    if (promotedNow || (!before && !current.is_draft)) {
      const link =
        before ??
        (await prisma.brandInfluencer.findUnique({
          where: { brand_id_influencer_id: { brand_id: brandId, influencer_id: id } },
          select: { id: true },
        }))
      if (link) await recordAdded(brandId, link.id, session.user.id, inf.handle ?? stored.handle, inf.platform ?? stored.platform)
    }

    // ── Custom column values ────────────────────────────────────────────────
    // Sent only when they changed (the client trims an unchanged map), and as
    // the row's complete set: a key left out is a value that was cleared.
    if (data.custom && typeof data.custom === "object" && !Array.isArray(data.custom)) {
      const link =
        before ??
        (await prisma.brandInfluencer.findUnique({
          where: { brand_id_influencer_id: { brand_id: brandId, influencer_id: id } },
          select: { id: true },
        }))
      if (link) await replaceCustomValues(brandId, link.id, data.custom as Record<string, unknown>)
    }

    // ── Provision GoAffPro affiliate on first transition into Deal Agreed ────
    if (before && bi.stage !== undefined && before.stage !== 4 && bi.stage === 4) {
      provisionGoAffProAffiliate({ brandId, brandInfluencerId: before.id }).then((result) => {
        if (!result.success && !result.skipped) {
          console.error("GoAffPro provisioning failed:", result.reason)
        }
      }).catch(console.error)
    }

    // Log only what actually changed
    const userId = session.user.id
    // Queued as thunks rather than started immediately: these are fire-and-
    // forget writes, and starting them together took one pooled connection per
    // log on top of the save that is still finishing.
    const logs: (() => Promise<void>)[] = []

    // Fields a person edited (not housekeeping like the cached avatar), plus
    // the brand-level notes / rate and custom column values, so the Influencers
    // List activity shows every edit.
    const editedFields = [
      ...Object.keys(inf).filter((k) => k !== "is_draft" && k !== "profile_image_url"),
      ...(bi.notes !== undefined ? ["notes"] : []),
      ...(bi.agreed_rate !== undefined ? ["agreed_rate"] : []),
      ...(data.custom && typeof data.custom === "object" && !Array.isArray(data.custom) ? ["custom_columns"] : []),
    ]
    if (before && editedFields.length > 0) {
      const who = savedInf ?? null
      logs.push(() =>
        logActivity({
          brandId,
          userId,
          action: "influencer.updated",
          entityType: "brand_influencer",
          entityId: before.id,
          details: { fields: editedFields, ...(who ? { handle: who.handle, platform: who.platform } : {}) },
        })
      )
    }

    if (before && bi.stage !== undefined && bi.stage !== before.stage) {
      logs.push(() =>
        logStageMove({
          brandId,
          userId,
          action: "pipeline.stage_changed",
          entityId: before.id,
          from: before.stage,
          to: bi.stage,
        })
      )
    }

    if (
      before &&
      bi.contact_status !== undefined &&
      bi.contact_status !== before.contact_status
    ) {
      logs.push(() =>
        logStageMove({
          brandId,
          userId,
          action: "pipeline.status_changed",
          entityId: before.id,
          from: before.contact_status,
          to: bi.contact_status,
          details: {
            ...(bi.contact_status === "not_interested" && data.ni_reason
              ? { ni_reason: data.ni_reason, ni_bucket: data.ni_bucket ?? null }
              : {}),
          },
        })
      )
    }

    if (
      before &&
      bi.approval_status !== undefined &&
      bi.approval_status !== before.approval_status
    ) {
      logs.push(() =>
        logActivity({
          brandId,
          userId,
          action: "influencer.approval_changed",
          entityType: "brand_influencer",
          entityId: before.id,
          details: {
            from: before.approval_status,
            to: bi.approval_status,
            notes: data.approval_notes ?? null,
          },
        })
      )
    }

    if (logs.length > 0) {
      // Sequential, for the same connection-pool reason as the writes above.
      void (async () => {
        for (const log of logs) await log()
      })().catch(console.error)
    }

    return NextResponse.json({
      success: true,
      id,
      ...(savedInf
        ? {
            // Blanked while the row is still a draft: the placeholder handle
            // is an implementation detail of the unique index.
            handle:   publicHandle((savedInf as { handle: string }).handle),
            platform: (savedInf as { platform: string }).platform,
            // Returned so the client can reconcile the two fields this route
            // rewrites. Without them the client kept showing an address it had
            // sent and the route had discarded, its diff saw no change, and the
            // value silently vanished on the next reload.
            email:             (savedInf as { email: string | null }).email,
            profile_image_url: (savedInf as { profile_image_url: string | null }).profile_image_url,
          }
        : {}),
      ...(savedBi
        ? {
            approval_status:   (savedBi as { approval_status: string | null }).approval_status,
            transferred_date: (savedBi as { transferred_date: Date | null }).transferred_date,
          }
        : {}),
    })
  } catch (err: any) {
    if (err?.code === "P2025") {
      return NextResponse.json({ error: "Not found", code: err.code }, { status: 404 })
    }

    // The full driver text — collation names, the parameter, the raw SQL error —
    // is for the log, not for the browser. It is unreadable to the person
    // editing an influencer and it describes our storage internals.
    console.error("PUT /influencers/[id]:", err?.code, err?.message)

    // The pool is momentarily empty — the save did not happen, but nothing is
    // wrong with it. 503 lets the client say "try again" instead of showing a
    // dead-end failure for something that would work a moment later. Logged
    // just above, so the driver text stays diagnosable.
    if (isDatabaseCapacityError(err)) {
      return databaseCapacityResponse()
    }

    // Length overflow is the one remaining failure a user can act on.
    if (err?.code === "P2000") {
      return NextResponse.json(
        { error: "One of the fields is too long to save. Please shorten it and try again." },
        { status: 400 }
      )
    }

    return NextResponse.json(
      { error: "Couldn't save this influencer. Please try again." },
      { status: 500 }
    )
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ brandId: string; id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { brandId, id } = await params
    const brand = await prisma.brand.findUnique({ where: { id: brandId } })
    if (!brand || brand.owner_id !== session.user.id) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    // ── Delete for real, not just the link ──────────────────────────────────
    // This used to delete ONLY the BrandInfluencer row. Two things were left
    // behind by that:
    //
    //   1. Every record owned by that membership — attribution, partner,
    //      custom values, outreach logs, content posts, detected posts,
    //      detection settings — kept pointing at a row that no longer existed.
    //      The schema declares onDelete: Cascade for these, but the tables are
    //      MyISAM, where MySQL accepts a foreign key and then ignores it, so
    //      nothing actually cascades and the children were orphaned. The same
    //      explicit, dependency-ordered cascade the global delete already
    //      performs (app/api/influencers/[id]) is done here.
    //
    //   2. The Influencer row itself, which is GLOBAL — /api/influencers/create
    //      reuses it by handle+platform. Re-adding the same handle afterwards
    //      therefore resurrected the old bio, avatar, email and stats instead
    //      of storing what was just fetched.
    //
    // The global row is only removed when THIS was its last membership. While
    // another brand still links it, it is that brand's data and must survive.
    const link = await prisma.brandInfluencer.findUnique({
      where: { brand_id_influencer_id: { brand_id: brandId, influencer_id: id } },
      select: { id: true, influencer: { select: { handle: true, platform: true } } },
    })
    if (!link) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const otherBrandLinks = await prisma.brandInfluencer.count({
      where: { influencer_id: id, id: { not: link.id } },
    })

    // One transaction, sequential array form — the form this codebase uses
    // everywhere except withUtf8mb4 (see lib/prisma.ts), and the one that holds
    // a single pooled connection rather than one per statement. A partial
    // delete therefore cannot leave a membership without its children, or
    // children without their membership.
    await prisma.$transaction([
      prisma.brandPartner.deleteMany({ where: { brand_influencer_id: link.id } }),
      prisma.attribution.deleteMany({ where: { brand_influencer_id: link.id } }),
      prisma.brandInfluencerCustomValue.deleteMany({ where: { brand_influencer_id: link.id } }),
      prisma.outreachLog.deleteMany({ where: { brand_influencer_id: link.id } }),
      prisma.contentPost.deleteMany({ where: { brand_influencer_id: link.id } }),
      prisma.detectedPost.deleteMany({ where: { brand_influencer_id: link.id } }),
      prisma.postDetectionSetting.deleteMany({ where: { brand_influencer_id: link.id } }),
      // Order history and monitoring runs are onDelete: SetNull in the schema:
      // they are the brand's own records and outlive the influencer, they just
      // lose the link. Deleting them would destroy financial and audit data.
      prisma.goAffProOrder.updateMany({
        where: { brand_influencer_id: link.id },
        data: { brand_influencer_id: null },
      }),
      prisma.shopifyOrder.updateMany({
        where: { brand_influencer_id: link.id },
        data: { brand_influencer_id: null },
      }),
      prisma.monitoringRun.updateMany({
        where: { brand_influencer_id: link.id },
        data: { brand_influencer_id: null },
      }),
      prisma.brandInfluencer.delete({ where: { id: link.id } }),
      ...(otherBrandLinks === 0
        ? [prisma.influencer.delete({ where: { id } })]
        : []),
    ])

    logActivity({
      brandId,
      userId: session.user.id,
      action: "influencer.removed",
      entityType: "brand_influencer",
      entityId: link.id,
      // Kept in the log itself: the row is gone, so the activity list can only
      // name the creator from here.
      details: { handle: link.influencer?.handle ?? null, platform: link.influencer?.platform ?? null, influencerId: id },
    }).catch(console.error)

    // The id is returned so the client can drop exactly this row from its own
    // state and from the shared cache entry, rather than inferring it.
    return NextResponse.json({
      success: true,
      id,
      /** False when another brand still links this influencer, so the global row stays. */
      influencerDeleted: otherBrandLinks === 0,
    })
  } catch (err: any) {
    if (err.code === "P2025") {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    // Same split as the PUT above: log the driver text, show the user a
    // sentence. This previously returned err.message straight to the browser.
    console.error("DELETE /influencers/[id]:", err?.code, err?.message)

    if (isDatabaseCapacityError(err)) {
      return databaseCapacityResponse()
    }

    return NextResponse.json(
      { error: "Couldn't delete this influencer. Please try again." },
      { status: 500 }
    )
  }
}