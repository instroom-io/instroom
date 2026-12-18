require('dotenv').config()
const { PrismaClient } = require('@prisma/client')
const prisma = new PrismaClient()
async function main() {
  const total = await prisma.influencer.count({ where: { platform: 'Instagram', is_draft: false } })
  const travel = await prisma.influencer.findMany({
    where: { platform: 'Instagram', is_draft: false, niche: { contains: 'Travel' }, location: { in: ['USA', 'US', 'United States'] }, follower_count: { gte: 1000, lte: 10000 }, email: { not: null } },
    select: { handle: true, platform: true, niche: true, follower_count: true, location: true },
    take: 5,
  })
  console.log(JSON.stringify({ totalInstagram: total, travel1kTo10kWithEmailSample: travel }))
}
main().catch(e => { console.error(e.message); process.exitCode = 1 }).finally(() => prisma.$disconnect())
