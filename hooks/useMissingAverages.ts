"use client"

import { useEffect, useState } from "react"
import { avgsMissing } from "@/lib/avg-metrics"
import { invalidateInfluencerDerivedCaches } from "@/lib/cache-invalidation"

type Num = number | string | null | undefined
type Filled = { avgLikes: number; avgComments: number; avgViews: number }

const asked = new Set<string>()
const filled = new Map<string, Filled>()

export function useMissingAverages(brandId: string | null | undefined, biId: string | null | undefined, likes: Num, comments: Num, views: Num) {
  const [, rerender] = useState(0)
  const missing = avgsMissing(likes, comments, views)

  useEffect(() => {
    if (!missing || !brandId || !biId || biId.startsWith("temp-") || asked.has(biId)) return
    asked.add(biId)
    fetch(`/api/brand/${brandId}/influencers/${biId}/averages`, { method: "POST" })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        const a: Filled | null = body?.averages ?? null
        if (!a) return
        filled.set(biId, a)
        invalidateInfluencerDerivedCaches(brandId)
        rerender((n) => n + 1)
      })
      .catch(() => {})
  }, [missing, brandId, biId])

  const result = missing && biId ? filled.get(biId) : undefined
  if (!result) return { likes, comments, views }
  return { likes: result.avgLikes, comments: result.avgComments, views: result.avgViews }
}
