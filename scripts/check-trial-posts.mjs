import { PrismaClient } from "@prisma/client"
import { lookupInstagram, discoveryFields } from "../lib/discovery-posts.mjs"
import { readFileSync } from "node:fs"
import { setTimeout as wait } from "node:timers/promises"
const handles = JSON.parse(readFileSync(0,"utf8").replace(/^\uFEFF/,""))
if (!Array.isArray(handles) || handles.length > 100 || !process.env.META_INSTAGRAM_ACCESS_TOKEN) throw Error("Expected up to 100 handles and a Meta token")
const db = new PrismaClient()
try {
  const rows = await db.influencer.findMany({where:{platform:"Instagram", handle:{in:handles},is_draft:false}, select:{id:true,handle:true,engagement_posts:true}})
  if (rows.length !== handles.length) throw Error("Trial handles did not match")
  let dated = 0, failed = 0, engagement = 0, views = 0
  const pending = rows.filter(r => r.engagement_posts == null)
  console.log({matched:rows.length,pending:pending.length})
  let retries = 0
  while (pending.length) {
    const row = pending[0]
    let data
    try {
      data = discoveryFields(await lookupInstagram(row.handle,process.env.META_INSTAGRAM_ACCESS_TOKEN))
    } catch (error) {
      if (/failed \(4\)/.test(error.message) && retries < 9) {
        const minutes = Math.min(10, 2 ** retries++)
        console.log(new Date().toISOString(), {remaining:pending.length, retryMinutes:minutes})
        await wait(minutes * 60000)
        continue
      }
      if (!/failed \((100|110)\)/.test(error.message)) throw error
      failed++
      pending.shift()
      continue
    }
    if (data.discovery_engagement != null) engagement++
    if (data.discovery_views != null) views++
    await db.influencer.update({where:{id:row.id},data,select:{id:true}})
    pending.shift()
    if (data.last_post_at) dated++
  }
  console.log({matched:rows.length, dated, failed, engagement, views})
} finally { await db.$disconnect() }
