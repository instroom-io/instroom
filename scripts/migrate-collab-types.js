// One-off migration (INS-038): the 11 old Collaboration Types become Seeding,
// Gifting or UGC plus Paid / Affiliate add-ons. Saves product_details.collab,
// sets campaignType to the new type, keeps the old id as legacyCampaignType,
// and writes a History entry ("Collaboration type updated: Paid → Gifting · Paid")
// under the brand owner. Nothing is deleted.
//
// The app already maps old values on read (lib/collab-types), so this can run
// any time after the deploy. Safe to re-run: rows with a collab are skipped.
//
// Dry run (default):  node scripts/migrate-collab-types.js
// Apply:              node scripts/migrate-collab-types.js --apply

require("dotenv").config({ quiet: true })
const { PrismaClient } = require("@prisma/client")

const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL })

// Same table as LEGACY_COLLAB in lib/collab-types.ts.
const LEGACY = {
  "gifting":            ["seeding", false, null],
  "gifting-content":    ["gifting", false, null],
  "paid":               ["gifting", true,  null],
  "ugc":                ["ugc",     false, null],
  "ugc-paid":           ["ugc",     true,  null],
  "affiliate":          ["gifting", false, "link"],
  "affiliate-discount": ["gifting", false, "code"],
  "tiktok-shop":        ["gifting", false, "tiktok-shop"],
  "paid-affiliate":     ["gifting", true,  "link"],
  "tiktok-shop-paid":   ["gifting", true,  "tiktok-shop"],
  "ambassador":         ["gifting", false, null],
}
const OLD_LABEL = {
  "gifting": "Gifting – No Obligation", "gifting-content": "Gifting with Content", "paid": "Paid",
  "affiliate": "Affiliate – Commission Link", "affiliate-discount": "Affiliate – Discount Code", "ugc": "UGC",
  "tiktok-shop": "TikTok Shop", "paid-affiliate": "Paid + Affiliate", "ugc-paid": "UGC + Paid",
  "tiktok-shop-paid": "TikTok Shop + Paid", "ambassador": "Ambassador",
}
const TITLE = { seeding: "Seeding", gifting: "Gifting", ugc: "UGC" }
const newLabel = (c) => [TITLE[c.type], c.paid ? "Paid" : null, c.affiliate ? "Affiliate" : null].filter(Boolean).join(" · ")
const hasCollab = (d) => d.collab && typeof d.collab === "object" && TITLE[d.collab.type]

async function main() {
  const apply = process.argv.includes("--apply")
  const rows = await prisma.brandInfluencer.findMany({
    where: { product_details: { contains: "campaignType" } },
    select: { id: true, brand_id: true, product_details: true, brand: { select: { owner_id: true } } },
  })
  const counts = {}
  let todo = 0, skipped = 0, unknown = 0, changed = 0
  for (const row of rows) {
    let d
    try { d = JSON.parse(row.product_details || "{}") } catch { unknown++; continue }
    if (!d || typeof d !== "object" || hasCollab(d)) { skipped++; continue }
    const m = LEGACY[d.campaignType]
    if (!m) { unknown++; continue }
    const collab = { type: m[0], paid: m[1], affiliate: m[2] }
    const key = `${OLD_LABEL[d.campaignType]} → ${newLabel(collab)}`
    counts[key] = (counts[key] || 0) + 1
    todo++
    if (!apply) continue
    const next = { ...d, collab, campaignType: collab.type, legacyCampaignType: d.campaignType }
    // Only if nobody changed the row since it was read.
    const res = await prisma.brandInfluencer.updateMany({
      where: { id: row.id, product_details: row.product_details },
      data: { product_details: JSON.stringify(next) },
    })
    if (res.count === 0) continue
    changed++
    await prisma.activityLog.create({
      data: {
        brand_id: row.brand_id,
        user_id: row.brand.owner_id,
        action: "influencer.collab_type_migrated",
        entity_type: "brand_influencer",
        entity_id: row.id,
        details: JSON.stringify({ from: OLD_LABEL[d.campaignType], to: newLabel(collab), automatic: true, source: "Collaboration type redesign" }),
      },
    })
  }
  console.log(`Deals with an old type: ${todo} (already new: ${skipped}, unreadable/unknown: ${unknown})`)
  for (const [k, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${n}`)
  console.log(apply ? `Updated ${changed} deal(s).` : "Dry run — nothing changed. Re-run with --apply to update.")
}

main()
  .catch((e) => { console.error(e.message); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
