// app/api/brand/[brandId]/closed/route.ts
// FIXED: removed NOT clause that conflicted with OR and blocked for_order_creation records

import { fixedCommissionOf } from "@/lib/affiliate-setup"
import { readAdCodes } from "@/lib/ads-setup"
import { collabOf } from "@/lib/collab-types"
import { readDeal } from "@/lib/deal-posts"
import { NextRequest, NextResponse } from "next/server"
import { noPostClockStart } from "@/lib/post-tracker/no-post"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { isDatabaseCapacityError, databaseCapacityResponse } from "@/lib/db-capacity"
// The canonical union — redeclared locally before, so adding a column meant
// editing the same list in three files and the route silently disagreeing.
import { CLOSED_COLUMNS, type ClosedColumn } from "@/lib/post-tracker-status"
import { resolveCommissionRate } from "@/lib/pipeline-transitions"


function deriveClosedStatus(
  contactStatus: string,
  orderStatus: string | null,
  contentPosted: boolean,
  approvalStatus: string | null,
  storedClosedStatus: string | null
): ClosedColumn {
  // The canonical list, not a copy — see CLOSED_COLUMNS.
  const valid = CLOSED_COLUMNS

  // 1. The saved stage ALWAYS wins.
  //
  // Everything below this point is inference for rows that have never been
  // moved through the Post Tracker (legacy rows, or influencers that arrived
  // via the pipeline). Once PATCH has written product_details.closedStatus,
  // that value is the single source of truth and nothing here may override it
  // — not order_status, not content_posted, and not post detection.
  if (storedClosedStatus && valid.includes(storedClosedStatus as ClosedColumn)) {
    return storedClosedStatus as ClosedColumn
  }

  // 2. Hard exits
  if (approvalStatus === "Declined" || contactStatus === "not_interested") {
    return "No post"
  }

  // 3. Content posted
  if (contentPosted) return "Posted"

  // 4. Order flow
  if (orderStatus === "shipped")    return "In-Transit"
  if (orderStatus === "delivered")  return "Delivered"

  // 5. Default entry point for for_order_creation
  return "For Order Creation"
}

function safeJSONParse(value: string | null): Record<string, any> {
  if (!value) return {}
  try { return JSON.parse(value) }
  catch { return {} }
}

function formatFollowers(n: number): string {
  if (!n) return "0"
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M"
  if (n >= 1_000)     return (n / 1_000).toFixed(1).replace(/\.0$/, "") + "K"
  return String(n)
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ brandId: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { brandId } = await params

    const brand = await prisma.brand.findFirst({
      where: {
        id: brandId,
        OR: [
          { owner_id: session.user.id },
          { members: { some: { user_id: session.user.id } } },
        ],
      },
      select: { id: true },
    })

    if (!brand) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    // ── FIXED QUERY ─────────────────────────────────────────────────────────
    // OLD (broken): used OR + NOT which Prisma/MySQL resolves in a way that
    // excludes for_order_creation records even though they match the OR.
    //
    // NEW: single OR that covers every case we want to show in Post Tracker.
    // No NOT clause — exclusions are handled by deriveClosedStatus() instead.
    //
    // Cases included:
    //   A) contact_status = 'for_order_creation'  → For Order Creation column
    //   B) stage >= 6                              → In-Transit / Delivered / Posted
    //      (stage 5 = For Order Creation, set by pipeline PATCH)
    //      (stage 6 = In-Transit, 7 = Delivered, 8 = Posted, 9 = Issues)
    //   C) content_posted = true                  → Posted column
    //   D) order_status IN shipped/delivered       → In-Transit or Delivered
    //
    //   E) product_details carries closedStatus "No post" → No post column
    //
    //      Not derivable from the columns above, and its absence is what made a
    //      manual Delivered → No post move look like the card had been deleted.
    //      mapClosedToPipelineFields("No post") writes contact_status =
    //      "not_interested", stage = 0, content_posted = false and order_status =
    //      null, which fails A, B, C and D at once — so the row was excluded by
    //      this WHERE before deriveClosedStatus could classify it. The note below
    //      always claimed such rows were fetched and then classified; they were
    //      never fetched.
    //
    //      Matched on the saved stage itself, which deriveClosedStatus already
    //      treats as the source of truth. That keeps it precise: only rows a user
    //      deliberately parked in No post from THIS board come back, not every
    //      pipeline "Not Interested" influencer that never reached Post Tracker.
    //
    // NOT included (naturally excluded because none of A-E match):
    //   - contacted, negotiating, agreed, etc. → stage 1-4, no for_order_creation
    //   - not_interested that never entered Post Tracker → no saved stage
    const rows = await prisma.brandInfluencer.findMany({
      where: {
        brand_id: brandId,
        OR: [
          { contact_status: "for_order_creation" },
          { stage: { gte: 5 } },
          { content_posted: true },
          { order_status: { in: ["shipped", "delivered"] } },
          // product_details is written with JSON.stringify, so the key and its
          // value sit adjacent with no whitespace between them.
          { product_details: { contains: '"closedStatus":"No post"' } },
        ],
      },
      // `select` instead of `include` — only pull the columns this route actually
      // reads below, instead of every column on BrandInfluencer/Influencer/Campaign.
      select: {
        id: true,
        influencer_id: true,
        campaign_id: true,
        contact_status: true,
        stage: true,
        order_status: true,
        content_posted: true,
        approval_status: true,
        approval_notes: true,
        product_details: true,
        agreed_rate: true,
        currency: true,
        deliverables: true,
        deadline: true,
        notes: true,
        shipped_at: true,
        delivered_at: true,
        post_url: true,
        posted_at: true,
        likes_count: true,
        comments_count: true,
        engagement_count: true,
        views_count: true,
        internal_rating: true,
        updated_at: true,
        created_at: true,
        campaign: { select: { name: true } },
        partner: { select: { default_commission: true } },
        // "Affiliate link missing" on the card (INS-045).
        attribution: { select: { affiliate_link: true, coupon: true } },
        influencer: {
          select: {
            full_name: true,
            handle: true,
            platform: true,
            follower_count: true,
            engagement_rate: true,
            avg_likes: true,
            avg_comments: true,
            avg_views: true,
            niche: true,
            location: true,
            email: true,
            profile_image_url: true,
            bio: true,
          },
        },
      },
      orderBy: { updated_at: "desc" },
      // Bound the result set — this endpoint loads on every Post Tracker visit
      // and the OR clause can otherwise match a brand's entire (ever-growing)
      // influencer roster. 500 comfortably covers real-world board/list sizes;
      // ordering by updated_at desc keeps the most recently active rows first.
      take: 500,
    })

    // ── Automatic Post Detection evidence ───────────────────────────────────
    // The Post Tracker only allows a manual move to "Posted" when there is
    // evidence of a published post. A manually entered post_url is one form of
    // evidence; a post found by Automatic Post Detection is the other, and the
    // rows already exist in DetectedPost — so surface a count per influencer
    // instead of making the client fetch the detection endpoint per card.
    //
    // Only posts published since tracking started count — the row's In-Transit
    // date (shipped_at, else delivered_at), the same cutoff the detection pass
    // uses (lib/post-tracker/monitor.ts). That cutoff differs per row, so the
    // count is taken over a narrow select rather than a groupBy. Scoped by
    // brand_id as well as the id list so another workspace's rows can never be
    // counted.
    const detectionRows = rows.length
      ? await prisma.detectedPost.findMany({
          where: {
            brand_id: brandId,
            brand_influencer_id: { in: rows.map((r) => r.id) },
          },
          select: { brand_influencer_id: true, published_at: true, detected_at: true },
        })
      : []

    // Ship date only — delivered_at is usually when the card was dragged, not a
    // real delivery, and fell after genuine posts. Undated rows were already
    // windowed at import (detectionWindowStart in lib/post-tracker-status.ts).
    const trackingSinceById = new Map(rows.map((r) => [r.id, r.shipped_at ?? null]))
    const detectionByInfluencer = new Map<string, { count: number; latest: Date | null }>()
    for (const d of detectionRows) {
      const since = trackingSinceById.get(d.brand_influencer_id)
      if (since && (!d.published_at || d.published_at < since)) continue
      const entry = detectionByInfluencer.get(d.brand_influencer_id) ?? { count: 0, latest: null }
      entry.count += 1
      if (!entry.latest || d.detected_at > entry.latest) entry.latest = d.detected_at
      detectionByInfluencer.set(d.brand_influencer_id, entry)
    }

    const data = rows.map((row) => {
      const detection = detectionByInfluencer.get(row.id)
      const productDetails = safeJSONParse(row.product_details)
      const inf = row.influencer

      const closedStatus = deriveClosedStatus(
        row.contact_status,
        row.order_status,
        row.content_posted,
        row.approval_status,
        productDetails.closedStatus || null
      )

      return {
        id:            row.id,
        influencerId:  row.influencer_id,
        campaignId:    row.campaign_id,
        campaignName:  row.campaign?.name || null,

        influencer:      inf?.full_name || inf?.handle || "Unknown",
        handle:          inf?.handle || "",
        platform:        inf?.platform
          ? inf.platform.charAt(0).toUpperCase() + inf.platform.slice(1)
          : "Instagram",

        followers:       formatFollowers(inf?.follower_count || 0),
        followerCount:   inf?.follower_count || 0,
        avgLikes:        inf?.avg_likes ?? null,
        avgComments:     inf?.avg_comments ?? null,
        avgViews:        inf?.avg_views ?? null,
        engagementRate:  inf?.engagement_rate
          ? `${Number(inf.engagement_rate).toFixed(1)}%`
          : "0%",

        niche:           inf?.niche            || "",
        location:        inf?.location         || "",
        email:           inf?.email            || "",
        profileImageUrl: inf?.profile_image_url || null,
        bio:             inf?.bio              || "",

        closedStatus,

        contactStatus:   row.contact_status,
        stage:           row.stage,
        orderStatus:     row.order_status,
        contentPosted:   row.content_posted,
        approvalStatus:  row.approval_status,
        approvalNotes:   row.approval_notes   || "",

        agreedRate:      row.agreed_rate ? Number(row.agreed_rate) : null,
        commissionRate:  resolveCommissionRate({ partnerDefault: row.partner?.default_commission, productDetails: row.product_details }),
        commissionFixed: fixedCommissionOf(row.product_details),
        affiliateLink:   row.attribution?.affiliate_link ?? null,
        coupon:          row.attribution?.coupon ?? null,
        currency:        row.currency,
        deliverables:    row.deliverables,
        deadline:        row.deadline?.toISOString()     || null,
        notes:           row.notes                       || "",

        // The new type (INS-038); old values are mapped on read.
        campaignType:    collabOf(productDetails)?.type ?? null,
        collab:          collabOf(productDetails),
        productDetails:  row.product_details,
        deal:            readDeal(productDetails),
        adCodes:         readAdCodes(productDetails),

        shippedAt:       row.shipped_at?.toISOString()   || null,
        deliveredAt:     row.delivered_at?.toISOString() || null,
        trackingNumber:  productDetails.trackingNumber   || null,
        usageRights:     productDetails.usageRights      || null,
        usageRightsPeriod: typeof productDetails.usageRightsPeriod === "string" ? productDetails.usageRightsPeriod : "",
        contentReceivedAt: typeof productDetails.contentReceivedAt === "string" ? productDetails.contentReceivedAt : null,
        driveLink:       productDetails.driveLink        || null,

        postUrl:         row.post_url,
        postedAt:        row.posted_at?.toISOString()    || null,

        // Automatic Post Detection results for this influencer. 0 means
        // detection has found nothing yet (or was never enabled), in which case
        // the manual Post URL requirement still applies.
        detectedPostCount:  detection?.count ?? 0,
        latestDetectedAt:   detection?.latest?.toISOString() ?? null,

        likesCount:      row.likes_count      || 0,
        commentsCount:   row.comments_count   || 0,
        engagementCount: row.engagement_count || 0,
        viewsCount:      row.views_count      || 0,

        paidCollabData:  productDetails.paidCollab || null,
        completed:       productDetails.completed === true,
        needsReview:     productDetails.needsReview === true && productDetails.completed !== true,
        autoNoPostAt:    closedStatus === "No post" && productDetails.autoNoPost?.at ? String(productDetails.autoNoPost.at) : null,
        // Late vs Lost (INS-015): Lost is stored by the 90-day rule; the clock
        // start lets the card show "Late · day N".
        noPostLostAt:    closedStatus === "No post" && productDetails.noPostLost?.at ? String(productDetails.noPostLost.at) : null,
        noPostSince:     closedStatus === "No post" ? noPostClockStart(productDetails, row.delivered_at)?.toISOString() ?? null : null,

        internalRating:  row.internal_rating ? Number(row.internal_rating) : null,
        lastContact:     row.updated_at.toISOString(),
        createdAt:       row.created_at.toISOString(),
      }
    })

    return NextResponse.json({ success: true, data })
  } catch (error: any) {
    console.error("GET closed error:", error)
    // Same capacity handling as the influencer list and the Pipeline board.
    if (isDatabaseCapacityError(error)) return databaseCapacityResponse()
    return NextResponse.json(
      { error: "Failed to fetch data", detail: error?.message },
      { status: 500 }
    )
  }
}