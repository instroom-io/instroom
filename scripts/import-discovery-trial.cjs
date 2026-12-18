require('dotenv').config()
const fs = require('node:fs')
const { PrismaClient } = require('@prisma/client')

const prisma = new PrismaClient()
const input = process.argv[2]
if (!input) throw new Error('Pass a JSON file containing CSV rows')

function normalize(row) {
  const handle = String(row['Instagram Handle'] || '').trim().replace(/^@/, '').toLowerCase()
  if (!/^[a-z0-9._]{1,30}$/.test(handle)) return null
  const rawEmail = String(row['Contact Info / Email'] || '').trim()
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : null
  const count = Number(String(row['Followers Count'] || '').replace(/,/g, ''))
  return {
    handle, platform: 'Instagram', niche: String(row.Niche || '').trim() || null,
    gender: String(row.Gender || '').trim() || null,
    location: String(row.Location || '').trim() || null,
    email, follower_count: Number.isSafeInteger(count) && count >= 0 ? count : 0,
    social_link: `https://www.instagram.com/${handle}/`,
  }
}

async function main() {
  const rows = JSON.parse(fs.readFileSync(input, 'utf8'))
  const unique = [...new Map(rows.map(normalize).filter(Boolean).map(r => [r.handle, r])).values()]
  console.log(JSON.stringify({sourceRows: rows.length, validUnique: unique.length, existing: await prisma.influencer.count({where: {platform: 'Instagram'}})}))
  const result = await prisma.influencer.createMany({data: unique, skipDuplicates: true})
  console.log(JSON.stringify({inserted: result.count, duplicates: unique.length - result.count}))
}
main().catch(e => { console.error(e.message); process.exitCode = 1 }).finally(() => prisma.$disconnect())
