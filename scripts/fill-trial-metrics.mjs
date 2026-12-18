import { PrismaClient } from "@prisma/client"
import { readFileSync } from "node:fs"
const handles = JSON.parse(readFileSync(0,"utf8").trim())
if (!Array.isArray(handles) || handles.length !== 100) throw Error("Expected 100 trial handles")
const base = (process.env.NEXT_PUBLIC_INSTROOM_API_BASE_URL || process.env.INSTROOM_API_BASE_URL).trim().replace(/\/+$/,"")
if (!base.startsWith("https://")) throw Error("Missing API URL")
const db = new PrismaClient()
const read = () => db.influencer.findMany({
  where:{platform:"Instagram",handle:{in:handles},is_draft:false},
  select:{id:true,handle:true,engagement_rate:true,avg_views:true,discovery_engagement:true,discovery_views:true}
})
const missingRate = r => !Number(r.engagement_rate) && r.discovery_engagement == null
const missingViews = r => !r.avg_views && r.discovery_views == null
const report = rows => console.log({total:rows.length, missingRate:rows.filter(missingRate).length, missingViews:rows.filter(missingViews).length, bothAvailable:rows.filter(r=>!missingRate(r)&&!missingViews(r)).length})
try {
  const rows = await read()
  if(rows.length !== 100) throw Error("Trial mismatch")
  report(rows)
  const queue = rows.filter(r=>missingRate(r)||missingViews(r))
  const errors = {}
  let stopped=false, done=0
  async function worker(){
    while(queue.length && !stopped){
      const r=queue.shift()
      if(!/^[\w.]{1,30}$/.test(r.handle)) continue
      let d
      try {
        const res=await fetch(base+'/v2/'+r.handle+'/instagram',{headers:{Accept:'application/json'},signal:AbortSignal.timeout(25000)})
        if([401,402,403,429].includes(res.status)) stopped=true
        if(!res.ok) throw Error(String(res.status))
        const b=await res.json()
        d=b.data||b.user||b
      } catch(e) {
        const key = /^\d+$/.test(e.message)?e.message:e.name
        errors[key]=(errors[key]||0)+1
        continue
      }
      const rate=Number(String(d.engagement_rate??'').trim().replace(/%$/,''))
      const m=String(d.avg_video_views??d.avg_views).replace(/,/g,'').trim().match(/^(\d+(?:\.\d+)?)\s*([km]?)$/i)
      const views=m?Math.round(+m[1]*({k:1000,m:1000000}[m[2].toLowerCase()]||1)):null
      const data={}
      if(missingRate(r)&&Number.isFinite(rate)&&rate>0) data.engagement_rate=rate
      if(missingViews(r)&&views>0&&views<=2147483647) data.avg_views=views
      if(Object.keys(data).length) await db.influencer.updateMany({where:{id:r.id,handle:r.handle,engagement_rate:r.engagement_rate,avg_views:r.avg_views},data})
      if(++done%20===0) console.log({done})
    }
  }
  if(process.argv.includes('--apply')) await Promise.all([worker(),worker(),worker()])
  console.log({done,errors,unattempted:queue.length})
  report(await read())
} finally {await db.$disconnect()}
