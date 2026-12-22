"use client"

import { Suspense } from "react"
import { DashboardSkeleton } from "@/components/shared/skeletons"
import { AnalyticsView } from "@/components/analytics/analytics-view"

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<DashboardSkeleton label="Fetching data..." />}>
      <AnalyticsView />
    </Suspense>
  )
}
