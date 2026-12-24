"use client"

import { useCallback } from "react"
import { type AccessOverrides, type BrandPage, canManageColumns, canViewListActivity, hasAccess, roleHasCapability } from "@/lib/role-capabilities"
import { useCachedFetch } from "@/lib/data-cache"

export function useBrandCapabilities(brandId: string | null | undefined) {
  const fetcher = useCallback(async () => {
    const res = await fetch("/api/brands/me")
    if (!res.ok) throw new Error(`Failed to fetch workspaces (${res.status})`)
    return (await res.json()) as { brands?: any[] }
  }, [])

  // One shared "/api/brands/me" entry for the whole app — this hook is mounted
  // by several components at once, which previously meant one request each.
  const { data, isLoading } = useCachedFetch(
    brandId ? "/api/brands/me" : null,
    fetcher
  )

  const brand = (data?.brands || []).find((b: any) => b.id === brandId)
  const role: string | null = brand?.role ?? null
  const overrides: AccessOverrides | null = brand?.permissions ?? null
  const loading = Boolean(brandId) && isLoading

  return {
    role,
    loading,
    isOwner: role === "owner",
    canApproveInfluencers: !loading && roleHasCapability(role, "approveInfluencers", overrides),
    canManageCampaigns: !loading && roleHasCapability(role, "manageCampaigns", overrides),
    canManageInfluencers: !loading && roleHasCapability(role, "manageInfluencers", overrides),
    canImportExport: !loading && roleHasCapability(role, "importExport", overrides),
    canManageColumns: !loading && canManageColumns(role),
    canViewListActivity: !loading && canViewListActivity(role),
    /** True while loading, to avoid a no-access flash. */
    canViewPage: (page: BrandPage) => loading || !role || hasAccess(role, `page.${page}`, overrides),
  }
}
