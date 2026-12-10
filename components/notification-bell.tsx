"use client"

// Header bell: the in-app side of sendNotification (lib/notifications).
// Polls every minute and when the tab regains focus.

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Bell } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

interface BellItem {
  id: string
  title: string
  message: string | null
  actionPath: string | null
  type: string | null
  isRead: boolean
  createdAt: string
}

const POLL_MS = 60_000

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return "just now"
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

export function NotificationBell() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<BellItem[]>([])
  const [unread, setUnread] = useState(0)

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" })
      if (!res.ok) return
      const data = (await res.json()) as { items: BellItem[]; unread: number }
      setItems(data.items)
      setUnread(data.unread)
    } catch {
      // Offline or signed out — keep what is shown.
    }
  }, [])

  useEffect(() => {
    // First load deferred a tick: the fetch result is external state arriving later.
    const first = setTimeout(() => void load(), 0)
    const timer = setInterval(() => void load(), POLL_MS)
    const onFocus = () => void load()
    window.addEventListener("focus", onFocus)
    return () => { clearTimeout(first); clearInterval(timer); window.removeEventListener("focus", onFocus) }
  }, [load])

  const markRead = async (body: { ids?: string[]; all?: boolean }) => {
    setItems((prev) => prev.map((n) => (body.all || body.ids?.includes(n.id) ? { ...n, isRead: true } : n)))
    setUnread((u) => (body.all ? 0 : Math.max(0, u - (body.ids?.length ?? 0))))
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => {})
  }

  const openItem = (n: BellItem) => {
    if (!n.isRead) void markRead({ ids: [n.id] })
    setOpen(false)
    if (n.actionPath) router.push(n.actionPath)
  }

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) void load() }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
          className="relative inline-flex h-8 w-8 items-center justify-center rounded-md text-gray-600 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1FAE5B]"
        >
          <Bell size={17} />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 min-w-[16px] rounded-full bg-red-500 px-1 text-center text-[10px] font-semibold leading-4 text-white">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <span className="text-sm font-semibold">Notifications</span>
          {unread > 0 && (
            <button type="button" onClick={() => void markRead({ all: true })} className="text-[11px] font-medium text-[#0F6B3E] hover:underline">
              Mark all as read
            </button>
          )}
        </div>
        <div className="max-h-96 overflow-y-auto">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-gray-400">No notifications yet</p>
          ) : (
            items.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => openItem(n)}
                className={cn(
                  "flex w-full gap-2 border-b px-3 py-2.5 text-left last:border-b-0 hover:bg-gray-50",
                  !n.isRead && "bg-[#F0FAF4]"
                )}
              >
                <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", n.isRead ? "bg-transparent" : "bg-[#1FAE5B]")} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-gray-900">{n.title}</span>
                  {n.message && <span className="mt-0.5 line-clamp-2 block text-[11px] text-gray-500">{n.message}</span>}
                  <span className="mt-0.5 block text-[10px] text-gray-400">{timeAgo(n.createdAt)}</span>
                </span>
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
