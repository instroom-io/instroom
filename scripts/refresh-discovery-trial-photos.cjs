require('dotenv').config({ path: '.env.local' })
require('dotenv').config()
const { PrismaClient } = require('@prisma/client')
const prisma = new PrismaClient()
async function main() {
  const token = process.env.META_INSTAGRAM_ACCESS_TOKEN
  if (!token) throw new Error('Meta token missing')
  const creators = await prisma.influencer.findMany({
    where: { platform: 'Instagram', is_draft: false, niche: { contains: 'Travel' },
      location: { in: ['Canada'] }, follower_count: { gte: 1000, lte: 9999 }, email: { not: null } },
    select: { id: true, handle: true }, take: 100,
  })
  let pictures = 0, unavailable = 0
  for (const creator of creators) {
    const url = new URL('https://graph.facebook.com/v27.0/17841456893636311')
    url.searchParams.set('fields', `business_discovery.username(${creator.handle}){username,followers_count,profile_picture_url}`)
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    const body = await response.json().catch(() => ({}))
    const data = body.business_discovery
    if (!response.ok || !data || !Number.isSafeInteger(data.followers_count)) { unavailable++; continue }
    await prisma.influencer.update({ where: { id: creator.id }, data: {
      follower_count: data.followers_count,
      ...(typeof data.profile_picture_url === 'string' && data.profile_picture_url.startsWith('https://')
        ? { profile_image_url: data.profile_picture_url } : {}),
    } })
    if (data.profile_picture_url) pictures++
  }
  console.log(JSON.stringify({ checked: creators.length, pictures, unavailable }))
}
main().catch(e => { console.error(e.message); process.exitCode = 1 }).finally(() => prisma.$disconnect())
