import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"

export async function GET(request: Request) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return new Response(null, { status: 401 })
  const params = new URL(request.url).searchParams
  const raw = params.get("q")?.trim() || ""
  const term = raw.replace(/^@/, "").slice(0, 100)
  if (term.length < 2) return Response.json([])
  const platform = params.get("platform")
  const where = { is_draft: false, is_suspended: false, ...(platform ? { platform } : {}) }
  const startsWith = term.replace(/[\\%_]/g, "\\$&")
  const [niches, handles] = await Promise.all([
    raw.startsWith("@") ? [] : prisma.influencer.groupBy({
      by: ["niche"], where: { ...where, niche: { startsWith } },
      orderBy: { niche: "asc" }, take: 4,
    }),
    prisma.influencer.groupBy({
      by: ["handle"], where: { ...where, handle: { startsWith } },
      orderBy: { handle: "asc" }, take: 6,
    }),
  ])
  return Response.json([
    ...niches.map(row => row.niche).filter(Boolean),
    ...handles.map(row => "@" + row.handle),
  ].slice(0, 6), { headers: { "Cache-Control": "private, no-store" } })
}
