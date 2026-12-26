import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { visible } from "@/lib/creator-health.mjs"
import { resolveNiche } from "@/lib/niches.mjs"
import { shared } from "@/lib/discovery-cache.mjs"

export async function GET(request: Request) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return new Response(null, { status: 401 })
  const params = new URL(request.url).searchParams
  const raw = params.get("q")?.trim() || ""
  const term = raw.replace(/^@/, "").slice(0, 100)
  if (term.length < 2) return Response.json([])
  const platform = params.get("platform")
  const literal = (text: string) => text.replace(/[\\%_]/g, "\\$&")
  // An approved alias suggests its niche, next to labels that start with it: "home cook" also leads to Home Cooking.
  const niche = resolveNiche(raw)?.name
  const startsWith = literal(term.replace(/\s+/g, " "))
  const where = { is_draft: false, is_suspended: false, ...visible(), ...(platform ? { platform } : {}) }
  const [niches, handles] = await shared("suggest:" + JSON.stringify([raw.startsWith("@"), term, platform]), () => Promise.all([
    raw.startsWith("@") ? [] : prisma.influencer.groupBy({
      by: ["niche"], where: { ...where, OR: [{ niche: { startsWith } }, ...(niche ? [{ niche }] : [])] },
      orderBy: { niche: "asc" }, take: 12, // more than shown, as equivalent labels become one
    }),
    prisma.influencer.groupBy({
      by: ["handle"], where: { ...where, handle: { startsWith: literal(term) } },
      orderBy: { handle: "asc" }, take: 6,
    }),
  ]))
  const found = new Set(niches.map(row => row.niche && (resolveNiche(row.niche)?.name ?? row.niche)).filter(Boolean))
  return Response.json([
    ...[...found].slice(0, 4),
    ...handles.map(row => "@" + row.handle),
  ].slice(0, 6), { headers: { "Cache-Control": "private, no-store" } })
}
