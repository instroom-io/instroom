require('dotenv').config({ path: '.env.local' })
require('dotenv').config()
const { PrismaClient } = require('@prisma/client')
const prisma = new PrismaClient()
const handle = process.argv[2]
if (!handle || !/^[a-z0-9._]{1,30}$/.test(handle)) throw new Error('Pass a valid Instagram handle')

async function main() {
  const token = process.env.META_INSTAGRAM_ACCESS_TOKEN
  if (!token) throw new Error('META_INSTAGRAM_ACCESS_TOKEN is missing')
  const creator = await prisma.influencer.findFirst({ where: { handle, platform: 'Instagram' } })
  if (!creator) throw new Error('Creator not found')
  const url = new URL('https://graph.facebook.com/v27.0/17841456893636311')
  url.searchParams.set('fields', `business_discovery.username(${handle}){username,followers_count,profile_picture_url}`)
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  const body = await response.json()
  const count = body.business_discovery?.followers_count
  if (!response.ok || !Number.isSafeInteger(count)) throw new Error(body.error?.message || 'No follower count returned')
  const picture = body.business_discovery?.profile_picture_url
  await prisma.influencer.update({ where: { id: creator.id }, data: {
    follower_count: count,
    ...(typeof picture === 'string' && picture.startsWith('https://') ? { profile_image_url: picture } : {}),
  } })
  console.log(JSON.stringify({ handle, before: creator.follower_count, after: count, hasPicture: !!picture }))
}
main().catch(e => { console.error(e.message); process.exitCode = 1 }).finally(() => prisma.$disconnect())
