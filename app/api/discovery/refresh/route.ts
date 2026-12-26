import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"

import { INSTROOM_PROFILE_ENDPOINTS, PROFILE_LOOKUP_TIMEOUT_MS } from "@/components/table-sheet/constants"
import { creatorId, healthOf, sameAccount, saveHealth } from "@/lib/creator-health.mjs"
import { lookupInstagram, discoveryFields } from "@/lib/discovery-posts.mjs"

export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { id, source } = await req.json().catch(() => ({}))
  if (typeof id !== "string") return NextResponse.json({ error: "Creator ID required" }, { status: 400 })
  const creator = await prisma.influencer.findUnique({ where: { id } })
  if (!creator || creator.platform.toLowerCase() !== "instagram") {
    return NextResponse.json({ error: "Instagram creator not found" }, { status: 404 })
  }
  if (source === "instroom") {
    if (process.env.NODE_ENV !== "development") return NextResponse.json({error:"Local trial only"}, {status:403})
    const handle = creator.handle.trim().replace(/^@/, "").toLowerCase()
    if (!/^[a-z0-9._]{1,30}$/.test(handle)) return NextResponse.json({error:"Invalid handle"}, {status:400})
    const endpoint = INSTROOM_PROFILE_ENDPOINTS.instagram(handle)
    if (!endpoint.startsWith("https://")) return NextResponse.json({error:"Instroom API unavailable"}, {status:503})
    try {
      const res = await fetch(endpoint, { cache:"no-store", signal:AbortSignal.timeout(PROFILE_LOOKUP_TIMEOUT_MS) })
      if (!res.ok) throw Error()
      const body = await res.json()
      const d = body.data || body.user || body
      const rate = Number(String(d.engagement_rate ?? "N/A").trim().replace(/%$/, "") || NaN)
      const match = String(d.avg_video_views ?? d.avg_views).replace(/,/g,"").trim().match(/^(\d+(?:\.\d+)?)\s*([km]?)$/i)
      const views = match ? Math.round(Number(match[1]) * (match[2].toLowerCase() === "m" ? 1e6 : match[2] ? 1e3 : 1)) : NaN
      const data = {
        ...(Number.isFinite(rate) && rate > 0 ? {engagement_rate:rate} : {}),
        ...(views > 0 && views <= 2147483647 ? {avg_views:views} : {}),
      }
      if (!Object.keys(data).length) throw Error()
      await prisma.influencer.update({where:{id},data,select:{id:true}})
      return NextResponse.json({id})
    } catch {
      return NextResponse.json({error:"Instroom could not retrieve metrics for this profile."}, {status:502})
    }
  }
  const token = process.env.META_INSTAGRAM_ACCESS_TOKEN
  if (!token) return NextResponse.json({ error: "Meta access token is not configured" }, { status: 503 })

  let data
  try {
    data = await lookupInstagram(creator.handle, token)
  } catch {
    return NextResponse.json({ error: "Meta could not refresh this Instagram account." }, { status: 502 })
  }
  const states = await healthOf(prisma, [id])
  if (!states) return NextResponse.json({ error: "Meta could not refresh this Instagram account." }, { status: 502 })
  const health = states.get(id)
  // Not proven to be the same account: its numbers aren't saved as this creator's.
  const same = sameAccount(health, creatorId(data))
  if (same !== "yes") {
    await saveHealth(prisma, id, health, same === "no" ? "reused" : "unproven")
    return NextResponse.json({ error: "Meta could not refresh this Instagram account." }, { status: 502 })
  }
  const count = data.followers_count
  if (!Number.isSafeInteger(count) || count < 0) {
    return NextResponse.json({ error: "No follower count returned" }, { status: 502 })
  }

  // What Meta didn't return (hidden likes, no videos, no posts) must not erase what is saved.
  const found = Object.fromEntries(Object.entries(discoveryFields(data)).filter(([, value]) => value !== null))
  if (!("discovery_engagement" in found)) delete found.engagement_posts
  if (!("discovery_views" in found)) delete found.viewed_videos
  await prisma.influencer.update({ where: { id }, data: found })
  await saveHealth(prisma, id, health, "ok", { platformId: creatorId(data), postsVerified: "posts_checked_at" in found })
  return NextResponse.json({ id, handle: creator.handle, followers: count })
}
