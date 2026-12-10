// INS-013 one-off: gifting cards auto-moved to No post go back to Delivered.
// Needs DATABASE_URL. Dry run by default; --apply to write.

const { PrismaClient } = require("@prisma/client")

const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL })

function parse(raw) {
  try {
    const v = JSON.parse(raw || "{}")
    return v && typeof v === "object" && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

async function main() {
  console.log(`Database: ${new URL(process.env.DATABASE_URL).hostname}`)
  const rows = await prisma.brandInfluencer.findMany({
    where: { stage: 7 },
    select: {
      id: true, brand_id: true, product_details: true, updated_at: true,
      brand: { select: { name: true, owner_id: true } },
      influencer: { select: { full_name: true, handle: true } },
    },
  })
  const targets = rows.flatMap((row) => {
    const d = parse(row.product_details)
    if (!d || d.campaignType !== "gifting" || d.closedStatus !== "No post" || !d.autoNoPost) return []
    return [{ row, d }]
  })

  console.log(`Cards to move back to Delivered: ${targets.length}`)
  for (const { row } of targets) {
    console.log(`  ${row.brand?.name ?? row.brand_id} | ${row.influencer.full_name || row.influencer.handle} (${row.id})`)
  }
  if (!process.argv.includes("--apply")) {
    console.log("Dry run — nothing changed. Re-run with --apply to update.")
    return
  }

  let moved = 0
  for (const { row, d } of targets) {
    const next = { ...d, closedStatus: "Delivered", completed: false }
    delete next.autoNoPost
    const res = await prisma.brandInfluencer.updateMany({
      where: { id: row.id, brand_id: row.brand_id, updated_at: row.updated_at },
      data: { product_details: JSON.stringify(next) },
    })
    if (res.count === 0) {
      console.log(`  skipped ${row.id}: changed since it was read`)
      continue
    }
    moved++
    if (row.brand?.owner_id) {
      await prisma.activityLog.create({
        data: {
          brand_id: row.brand_id,
          user_id: row.brand.owner_id,
          action: "posttracker.stage_changed",
          entity_type: "brand_influencer",
          entity_id: row.id,
          details: JSON.stringify({ from: "No post", to: "Delivered", automatic: true, source: "No post not required (gifting)" }),
        },
      })
    }
  }
  console.log(`Moved ${moved} card(s) back to Delivered.`)
}

main()
  .catch((e) => { console.error(e.message); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
