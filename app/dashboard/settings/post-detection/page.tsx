"use client"

import { Suspense } from "react"
import { useSearchParams } from "next/navigation"
import AutoPostDetectionCard from "@/app/dashboard/post-tracker/AutoPostDetection"

// Settings › Post Detection (INS-018). Brand-wide detection settings — the
// brand Instagram account, hashtags, keyword and daily check times — live here,
// not inside one creator's Post tab, where they shared that creator's Save
// Changes and nobody looked for them.
function PostDetectionSettings() {
  const brandId = useSearchParams().get("brandId")

  if (!brandId) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-sm text-muted-foreground">Please select a workspace to set up post detection.</p>
      </div>
    )
  }

  return (
    <div className="max-w-3xl px-4 py-5 sm:px-6 sm:py-6 md:px-9 md:py-7">
      <div className="mb-6">
        <h1 className="text-lg font-semibold text-foreground">Post Detection</h1>
        <p className="text-xs text-muted-foreground">
          Find your creators&apos; posts automatically and move them to Posted. Applies to every creator of this workspace.
        </p>
      </div>
      <AutoPostDetectionCard brandId={brandId} />
    </div>
  )
}

export default function PostDetectionSettingsPage() {
  return (
    <Suspense fallback={null}>
      <PostDetectionSettings />
    </Suspense>
  )
}
