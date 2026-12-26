export type BrandCapability = "approveInfluencers" | "manageCampaigns" | "manageInfluencers" | "importExport"

export const ROLE_CAPABILITIES: Record<string, BrandCapability[]> = {
  manager: ["approveInfluencers", "manageCampaigns", "manageInfluencers", "importExport"],
  // Researchers can't approve or manage campaigns.
  researcher: ["manageInfluencers", "importExport"],
  viewer: [],
}

// Legacy/unrecognized roles (e.g. the retired "collaborator" default) inherit
// manager-level access rather than losing capabilities they already had.
export const FALLBACK_CAPABILITIES = ROLE_CAPABILITIES.manager

// Pages the owner can hide per member; visible by default, except to researchers.
export type BrandPage = "inbox" | "pipeline" | "postTracker" | "content" | "brandPartners" | "community" | "analytics"

export const PAGE_PATHS: Record<BrandPage, string> = {
  inbox: "/dashboard/inbox",
  pipeline: "/dashboard/pipeline",
  postTracker: "/dashboard/post-tracker",
  content: "/dashboard/content",
  brandPartners: "/dashboard/brand-partners",
  community: "/dashboard/community",
  analytics: "/dashboard/analytics",
}

export type AccessKey = BrandCapability | `page.${BrandPage}`

/** Owner's per-member changes; missing keys follow the role. */
export type AccessOverrides = Partial<Record<AccessKey, boolean>>

export const CAPABILITY_LABELS: { key: BrandCapability; label: string; description: string }[] = [
  { key: "manageInfluencers", label: "Add & edit influencers", description: "Add influencers, fill in details and move them on the Pipeline" },
  { key: "approveInfluencers", label: "Approve & orders", description: "Approve or decline influencers, Shopify orders, Post Tracker actions" },
  { key: "manageCampaigns", label: "Campaigns & partners", description: "Campaigns, Brand Partners and SOPs" },
  { key: "importExport", label: "Import / Export", description: "Import and export the Influencers List" },
]

export const PAGE_LABELS: { key: BrandPage; label: string }[] = [
  { key: "inbox", label: "Inbox" },
  { key: "pipeline", label: "Pipeline" },
  { key: "postTracker", label: "Post Tracker" },
  { key: "content", label: "Content" },
  { key: "brandPartners", label: "Brand Partners" },
  { key: "community", label: "Community" },
  { key: "analytics", label: "Analytics" },
]

const ACCESS_KEYS = new Set<string>([
  ...CAPABILITY_LABELS.map((c) => c.key),
  ...PAGE_LABELS.map((p) => `page.${p.key}`),
])

export function parseAccessOverrides(raw: unknown): AccessOverrides {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  const out: AccessOverrides = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (ACCESS_KEYS.has(key) && typeof value === "boolean") out[key as AccessKey] = value
  }
  return out
}

export function roleDefaultAccess(role: string | null | undefined, key: AccessKey): boolean {
  if (role === "owner") return true
  if (!role) return false
  if (key.startsWith("page.")) return role !== "researcher"
  return (ROLE_CAPABILITIES[role] ?? FALLBACK_CAPABILITIES).includes(key as BrandCapability)
}

export function hasAccess(role: string | null | undefined, key: AccessKey, overrides?: AccessOverrides | null): boolean {
  if (role === "owner") return true
  if (!role) return false
  const override = overrides?.[key]
  return typeof override === "boolean" ? override : roleDefaultAccess(role, key)
}

export function roleHasCapability(
  role: string | null | undefined,
  capability: BrandCapability,
  overrides?: AccessOverrides | null
): boolean {
  return hasAccess(role, capability, overrides)
}

/**
 * Declining a creator (not_interested) or moving them to the Post Tracker
 * (for_order_creation), and undoing either, needs the right to approve.
 */
export function contactStatusNeedsApproval(next: string, current: string | null | undefined): boolean {
  const from = current ?? "not_contacted"
  return next !== from && [next, from].some((s) => s === "not_interested" || s === "for_order_creation")
}

/**
 * Adding or deleting an Influencers List column: the owner (admin) and
 * managers only. Listed explicitly, so a legacy or unknown role (e.g. the
 * retired "collaborator") can't add or delete columns either.
 */
export function canManageColumns(role: string | null | undefined): boolean {
  return role === "owner" || role === "manager"
}

/** Viewing the Influencers List activity (who added, edited, approved, deleted): owner (admin) and managers only. */
export function canViewListActivity(role: string | null | undefined): boolean {
  return role === "owner" || role === "manager"
}

/** Report share links: owner and managers only. */
export const canManageShareLinks = canManageColumns

export function pageForPath(pathname: string): BrandPage | null {
  for (const [page, path] of Object.entries(PAGE_PATHS) as [BrandPage, string][]) {
    if (pathname === path || pathname.startsWith(`${path}/`)) return page
  }
  return null
}
