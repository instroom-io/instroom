// In-app notifications for the header bell. sendNotification (lib/notifications)
// has always saved one row per notification; this is what reads them back.

import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth/next"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"

const LIMIT = 20

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const [items, unread] = await Promise.all([
    prisma.notification.findMany({
      where: { user_id: session.user.id },
      orderBy: { created_at: "desc" },
      take: LIMIT,
      select: { id: true, title: true, message: true, action_url: true, notification_type: true, is_read: true, created_at: true },
    }),
    prisma.notification.count({ where: { user_id: session.user.id, is_read: false } }),
  ])

  return NextResponse.json({
    unread,
    items: items.map((n) => ({
      id: n.id,
      title: n.title,
      message: n.message,
      // Stored absolute for email; the bell navigates within the app.
      actionPath: toPath(n.action_url),
      type: n.notification_type,
      isRead: n.is_read,
      createdAt: n.created_at.toISOString(),
    })),
  })
}

/** Body: { ids: string[] } to mark some read, or { all: true }. */
export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const body = (await req.json().catch(() => ({}))) as { ids?: unknown; all?: unknown }
  const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === "string") : []
  if (body.all !== true && ids.length === 0) return NextResponse.json({ error: "Nothing to mark" }, { status: 400 })

  await prisma.notification.updateMany({
    where: { user_id: session.user.id, is_read: false, ...(body.all === true ? {} : { id: { in: ids } }) },
    data: { is_read: true, read_at: new Date() },
  })
  return NextResponse.json({ success: true })
}

function toPath(url: string | null): string | null {
  if (!url) return null
  try {
    const u = new URL(url, "http://local")
    return u.pathname.startsWith("/dashboard") ? `${u.pathname}${u.search}` : null
  } catch {
    return null
  }
}
