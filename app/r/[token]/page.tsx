import type { Metadata } from "next"
import { Suspense } from "react"
import { findShareLink, cleanShareFilters, showReportFooter } from "@/lib/report-share"
import { AnalyticsView } from "@/components/analytics/analytics-view"
import { DashboardSkeleton } from "@/components/shared/skeletons"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Campaign report | Instroom",
  // Replaces the openGraph from app/layout.tsx, so shared reports carry no
  // Instroom preview image or site name (INS-116).
  openGraph: { title: "Campaign report" },
  robots: { index: false, follow: false },
}

export default async function SharedReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const link = await findShareLink(token)

  if (!link || link.revoked_at) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 text-center">
        <div>
          <p className="text-lg font-semibold text-gray-800">
            {link ? "This report link was turned off" : "This report link doesn't exist"}
          </p>
          <p className="mt-1 text-sm text-gray-500">Ask the person who shared it for a new link.</p>
        </div>
      </div>
    )
  }

  return (
    <Suspense fallback={<DashboardSkeleton label="Loading report..." />}>
      <AnalyticsView
        shared={{
          token,
          brandName: link.brand.name,
          filters: cleanShareFilters(link.filters),
          showFooter: await showReportFooter(link.brand_id),
        }}
      />
    </Suspense>
  )
}
