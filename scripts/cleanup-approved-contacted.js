// One-off cleanup: bulk approve used to save contact_status "contacted" while
// the card stayed at stage 1 (For Outreach). Resets those rows to
// "not_contacted", which is what single approve writes.
//
// Dry run (default):  node scripts/cleanup-approved-contacted.js
// Apply:              node scripts/cleanup-approved-contacted.js --apply

require("dotenv").config({ quiet: true })
const { PrismaClient } = require("@prisma/client")

const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL })
const where = { approval_status: "Approved", stage: 1, contact_status: "contacted" }

async function main() {
  const count = await prisma.brandInfluencer.count({ where })
  const brands = await prisma.brandInfluencer.groupBy({ by: ["brand_id"], where, _count: { _all: true } })
  console.log(`Rows to reset: ${count} across ${brands.length} brand(s)`)
  for (const b of brands) console.log(`  ${b.brand_id}: ${b._count._all}`)

  if (!process.argv.includes("--apply")) {
    console.log("Dry run — nothing changed. Re-run with --apply to update.")
    return
  }
  const res = await prisma.brandInfluencer.updateMany({ where, data: { contact_status: "not_contacted" } })
  console.log(`Updated ${res.count} row(s).`)
}

main()
  .catch((e) => { console.error(e.message); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
