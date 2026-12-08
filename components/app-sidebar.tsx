"use client"

import * as React from "react"
import { Suspense } from "react"
import { useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"

import type { Sidebar } from "@/components/ui/sidebar"
import { signOutEverywhere } from "@/lib/sign-out"
import { useCachedFetch } from "@/lib/data-cache"
import { DASHBOARD_NAV } from "@/components/sidebar/nav-config"
import { PortalSidebar } from "@/components/sidebar/portal-sidebar"
import { useBrandCapabilities } from "@/hooks/useBrandCapabilities"
import { pageForPath } from "@/lib/role-capabilities"

function AppSidebarInner({
  setView,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  setView?: (view: string) => void
}) {
  // useSearchParams is reactive to query-string-only changes (unlike usePathname),
  // which matters here: the brand selector often adds/updates ?brandId on the
  // SAME route (no pathname change) right after a first-time login. Reading it
  // once on mount via window.location.search would otherwise get stuck null
  // forever, and every sidebar link would keep losing brandId thereafter.
  const searchParams = useSearchParams()
  const brandId = searchParams.get("brandId")
  const { data: session, status } = useSession()
  // The session's image is copied at login and goes stale; read the current one
  // from the same cached profile the Settings page uses (and refreshes on upload).
  const { data: profile } = useCachedFetch<{ image?: string | null }>(
    status === "authenticated" ? "/api/settings/profile" : null,
    async () => {
      const r = await fetch("/api/settings/profile")
      if (!r.ok) throw new Error(`profile failed (${r.status})`)
      return await r.json()
    }
  )

  // Preserved from the previous NavMain implementation: brandId is threaded
  // onto every destination so it survives navigation.
  const transformHref = React.useCallback(
    (href: string) => {
      if (!brandId) return href
      const separator = href.includes("?") ? "&" : "?"
      return `${href}${separator}brandId=${brandId}`
    },
    [brandId]
  )

  // Hide pages the owner turned off.
  const { canViewPage } = useBrandCapabilities(brandId)
  const sections = React.useMemo(
    () =>
      DASHBOARD_NAV.map((section) => ({
        ...section,
        items: section.items.filter((item) => {
          const page = pageForPath(item.href)
          return !page || canViewPage(page)
        }),
      })),
    [canViewPage]
  )

  return (
    // Presentation is shared with the admin rail; only the config differs.
    <PortalSidebar
      sections={sections}
      onBrandClick={() => setView?.("dashboard")}
      brandAlt="Instroom Logo"
      transformHref={transformHref}
      user={{
        name: session?.user?.name || "User",
        email: session?.user?.email || undefined,
        image: profile?.image ?? session?.user?.image,
        settingsHref: transformHref("/dashboard/settings"),
        onSignOut: () => signOutEverywhere(),
      }}
      {...props}
    />
  )
}

export function AppSidebar(
  props: React.ComponentProps<typeof Sidebar> & { setView?: (view: string) => void }
) {
  return (
    <Suspense fallback={null}>
      <AppSidebarInner {...props} />
    </Suspense>
  )
}
