import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { discover } from "@/lib/meta-creator-test.mjs"
import { z } from "zod"

const filters = z.union([
  z.object({ query: z.string().trim().min(1).max(100), country: z.string().regex(/^([A-Z]{2})?$/) }).strict(),
  z.object({ username: z.string().regex(/^[A-Za-z0-9._]{1,30}$/) }).strict(),
])

export async function POST(req: Request) {
  const email = process.env.META_TEST_EMAIL
  const token = process.env.META_DISCOVERY_TEST_TOKEN
  if (process.env.NODE_ENV !== "development" || !email || !token) return new Response(null, { status: 404 })
  const session = await getServerSession(authOptions)
  if (!session?.user.id || session.user.email !== email || !req.headers.get("content-type")?.startsWith("application/json"))
    return new Response(null, { status: 403 })
  const parsed = filters.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: "Check the search filters." }, { status: 400 })
  try {
    return Response.json(await discover(token, { query: "", country: "", username: "", ...parsed.data }),
      { headers: { "Cache-Control": "private, no-store" } })
  } catch (error) {
    const code = (error as { code?: number }).code
    const message = code === 200 || code === 10 ? "Meta denied access. Check Creator Discovery permissions."
      : code === 190 ? "The Meta token is invalid or expired." : "Meta could not return these results. Please retry."
    return Response.json({ error: message }, { status: 502 })
  }
}
