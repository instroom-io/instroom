"use client"

import { usePathname, useSearchParams } from "next/navigation"
import { Lock } from "lucide-react"
import { useBrandCapabilities } from "@/hooks/useBrandCapabilities"
import { pageForPath } from "@/lib/role-capabilities"

/** Blocks pages the owner turned off for this member. */
export function PageAccessGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const brandId = useSearchParams().get("brandId")
  const { canViewPage } = useBrandCapabilities(brandId)
  const page = pageForPath(pathname)

  if (!page || canViewPage(page)) return <>{children}</>

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="max-w-sm rounded-xl border bg-white px-6 py-5 text-center">
        <div className="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-full bg-gray-100">
          <Lock className="h-4 w-4 text-gray-500" />
        </div>
        <p className="text-sm font-semibold text-gray-900">You don&apos;t have access to this page</p>
        <p className="mt-1 text-xs text-gray-500">Ask the workspace owner to turn it on in Team &amp; Collaborators.</p>
      </div>
    </div>
  )
}
