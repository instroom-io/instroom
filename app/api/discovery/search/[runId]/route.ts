import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isRunId, readCreatorRun } from "@/lib/socialcrawl"

// GET /api/discovery/search/[runId] — reads a running search (free; long-polls ~20s).
export async function GET(_req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { runId } = await params
  if (!isRunId(runId)) return NextResponse.json({ error: "Invalid search id." }, { status: 400 })

  const result = await readCreatorRun(runId)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json(result)
}
