import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { discoveryPhotos } from "@/lib/discovery-photos.mjs"

export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return new Response(null, { status: 401 })
  const ids = (await req.json().catch(() => null))?.ids
  if (!Array.isArray(ids) || !ids.length || ids.length > 10 ||
    ids.some(id => typeof id !== "string" || !id || id.length > 30)) {
    return new Response(null, { status: 400 })
  }
  const photos = await discoveryPhotos(prisma, ids)
  if (!photos) return new Response(null, { status: 503, headers: { "Retry-After": "3" } })
  return Response.json(photos)
}
