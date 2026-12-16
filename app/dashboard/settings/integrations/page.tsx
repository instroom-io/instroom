"use client"
// app/dashboard/settings/integrations/page.tsx

import { useEffect, useState, Suspense } from "react"
import { useSession } from "next-auth/react"
import { useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Link2, ShoppingCart, FolderOpen } from "lucide-react"
import { cn } from "@/lib/utils"
import { SettingsSkeleton } from "@/components/shared/skeletons"
import { fetchCached, invalidateCache, getCachedData } from "@/lib/data-cache"
import { invalidateInfluencerDerivedCaches } from "@/lib/cache-invalidation"

// App Store listing, or the install link until listed.
const SHOPIFY_INSTALL_URL = process.env.NEXT_PUBLIC_SHOPIFY_INSTALL_URL

/** Load Google's Picker library once. */
let pickerLoad: Promise<void> | null = null
function loadGooglePicker(): Promise<void> {
  pickerLoad ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script")
    script.src = "https://apis.google.com/js/api.js"
    script.onload = () => (window as any).gapi.load("picker", { callback: () => resolve(), onerror: reject })
    script.onerror = () => reject(new Error("Could not load Google Picker"))
    document.head.appendChild(script)
  }).catch((err) => {
    pickerLoad = null
    throw err
  })
  return pickerLoad
}

/**
 * Google's folder picker. Picking a folder there is what gives Instroom (which
 * only has the drive.file scope) access to it. Resolves the folder id, or null
 * when cancelled.
 */
async function pickDriveFolder(auth: { accessToken: string; apiKey: string; appId: string }): Promise<string | null> {
  await loadGooglePicker()
  const picker = (window as any).google.picker
  return new Promise((resolve) => {
    const view = new picker.DocsView(picker.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes("application/vnd.google-apps.folder")
    new picker.PickerBuilder()
      .setTitle("Choose where Instroom saves content")
      .addView(view)
      .setOAuthToken(auth.accessToken)
      .setDeveloperKey(auth.apiKey)
      .setAppId(auth.appId)
      .setCallback((data: any) => {
        if (data.action === picker.Action.PICKED) resolve(data.docs?.[0]?.id ?? null)
        else if (data.action === picker.Action.CANCEL) resolve(null)
      })
      .build()
      .setVisible(true)
  })
}

function LoadingScreen() {
  return (
    <SettingsSkeleton
      sections={[{ rows: 5, iconShape: "square", rightShape: "button" }]}
      label="Loading integrations…"
    />
  )
}

type Toast = { message: string; type: "success" | "error" }

/** The tool's real icon (its site favicon), so no logo files live in the repo. */
function BrandLogo({ domain, src }: { domain?: string; src?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src ?? `https://www.google.com/s2/favicons?domain=${domain}&sz=64`} alt="" width={20} height={20} className="h-5 w-5" />
}

function useToast() {
  const [toast, setToast] = useState<Toast | null>(null)
  const show = (message: string, type: Toast["type"]) => {
    setToast({ message, type })
    setTimeout(() => setToast(null), 3500)
  }
  return { toast, show }
}

type IntegrationId =
  | "uppromote"
  | "goaffpro"
  | "shopify"
  | "woocommerce"
  | "gdrive"

type IntegrationState = {
  connected: boolean
  connectedAs?: string
  unmatchedOrders?: number
  folderUrl?: string
  folderName?: string
}

type IntegrationsMap = Record<IntegrationId, IntegrationState>

const DEFAULT_STATE: IntegrationsMap = {
  uppromote: { connected: false },
  goaffpro: { connected: false },
  shopify: { connected: false },
  woocommerce: { connected: false },
  gdrive: { connected: false },
}

function IntegrationsContent() {
  const { status } = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { toast, show } = useToast()

  const brandId = searchParams.get("brandId")

  // Seeded from the shared cache (the same entry the Post Tracker reads), so a
  // revisit renders the connected integrations immediately.
  const cachedIntegrations = brandId
    ? getCachedData<{ integrations?: IntegrationsMap }>(`/api/settings/integrations?brandId=${brandId}`)
    : undefined

  const [loading, setLoading] = useState(cachedIntegrations === undefined)
  const [integrations, setIntegrations] = useState<IntegrationsMap>(
    cachedIntegrations?.integrations ?? DEFAULT_STATE
  )
  const [pendingId, setPendingId] = useState<IntegrationId | null>(null)
  const [goaffproSyncing, setGoaffproSyncing] = useState(false)

  const [goaffproModalOpen, setGoaffproModalOpen] = useState(false)
  const [goaffproAccessToken, setGoaffproAccessToken] = useState("")
  const [goaffproWebhookSecret, setGoaffproWebhookSecret] = useState("")

  const goaffproWebhookUrl =
    typeof window !== "undefined" && brandId
      ? `${window.location.origin}/api/webhooks/goaffpro/orders/${brandId}`
      : ""

  const [shopifySyncing, setShopifySyncing] = useState(false)
  const [shopifyModalOpen, setShopifyModalOpen] = useState(false)

  // Set by the link page.
  useEffect(() => {
    const gdrive = searchParams.get("gdrive")
    const shopifyDone = searchParams.get("shopify") === "connected"
    if (!gdrive && !shopifyDone) return
    if (shopifyDone) show("Shopify connected", "success")
    // Set by /api/drive/callback.
    if (gdrive === "connected") show("Google Drive connected", "success")
    else if (gdrive === "no_permission") show("Google Drive needs the Drive permission. Please connect again and tick the Drive box.", "error")
    else if (gdrive) show("Could not connect Google Drive", "error")

    const cleanUrl = new URL(window.location.href)
    cleanUrl.searchParams.delete("shopify")
    cleanUrl.searchParams.delete("gdrive")
    router.replace(cleanUrl.pathname + cleanUrl.search)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!brandId) {
      setLoading(false)
      return
    }

    if (status === "unauthenticated") {
      router.push("/login")
      return
    }
    if (status !== "authenticated") return

    // Shared cache entry — the same key the Post Tracker reads, so switching
    // between them does not repeat the request.
    fetchCached<any>(`/api/settings/integrations?brandId=${brandId}`, async () => {
      const r = await fetch(`/api/settings/integrations?brandId=${encodeURIComponent(brandId)}`)
      if (!r.ok) throw new Error(`Request failed (${r.status})`)
      return r.json()
    })
      .then((data) => {
        if (data.integrations) setIntegrations(data.integrations)
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [status, brandId, router])

  async function handleConnect(id: IntegrationId, label: string) {
    if (id === "goaffpro") {
      setGoaffproAccessToken("")
      setGoaffproWebhookSecret("")
      setGoaffproModalOpen(true)
      return
    }
    if (id === "shopify") {
      setShopifyModalOpen(true)
      return
    }
    if (id === "gdrive") {
      if (brandId) window.location.href = `/api/drive/connect?brandId=${encodeURIComponent(brandId)}`
      return
    }

    setPendingId(id)
    try {
      const res = await fetch("/api/settings/integrations/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, brandId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `Failed to connect ${label}`)
      invalidateCache(`/api/settings/integrations?brandId=${brandId}`)

      setIntegrations((prev) => ({
        ...prev,
        [id]: { connected: true, connectedAs: data.connectedAs },
      }))
      show(`${label} connected`, "success")
    } catch (err: any) {
      show(err.message || "Something went wrong", "error")
    } finally {
      setPendingId(null)
    }
  }

  async function handleGoAffProConnectSubmit() {
    if (!goaffproAccessToken.trim()) {
      show("GoAffPro access token is required", "error")
      return
    }

    setPendingId("goaffpro")
    try {
      const res = await fetch("/api/settings/integrations/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "goaffpro",
          brandId,
          accessToken: goaffproAccessToken.trim(),
          webhookSecret: goaffproWebhookSecret.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to connect GoAffPro")
      invalidateCache(`/api/settings/integrations?brandId=${brandId}`)

      setIntegrations((prev) => ({
        ...prev,
        goaffpro: { connected: true, connectedAs: data.connectedAs },
      }))
      setGoaffproModalOpen(false)
      show("GoAffPro connected", "success")
    } catch (err: any) {
      show(err.message || "Something went wrong", "error")
    } finally {
      setPendingId(null)
    }
  }

  async function handleChooseDriveFolder() {
    if (!brandId) return
    setPendingId("gdrive")
    try {
      const authRes = await fetch(`/api/drive/folder?brandId=${encodeURIComponent(brandId)}`)
      const auth = await authRes.json().catch(() => ({}))
      if (!authRes.ok) throw new Error(auth.error || "Could not open the folder picker")
      const folderId = await pickDriveFolder(auth)
      if (!folderId) return
      const res = await fetch("/api/drive/folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId, folderId }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || "Could not save the folder")
      setIntegrations((prev) => ({ ...prev, gdrive: { ...prev.gdrive, folderName: json.folderName, folderUrl: json.folderUrl } }))
      invalidateCache(`/api/settings/integrations?brandId=${brandId}`)
      show(`Content will be saved to "${json.folderName}"`, "success")
    } catch (err) {
      show((err as Error).message, "error")
    } finally {
      setPendingId(null)
    }
  }

  async function handleDisconnect(id: IntegrationId, label: string) {
    setPendingId(id)
    try {
      const res = await fetch("/api/settings/integrations/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, brandId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `Failed to disconnect ${label}`)

      setIntegrations((prev) => ({ ...prev, [id]: { connected: false } }))
      // Other pages (Post Tracker) read the same cached entry.
      invalidateCache(`/api/settings/integrations?brandId=${brandId}`)
      show(`${label} disconnected`, "success")
    } catch (err: any) {
      show(err.message || "Something went wrong", "error")
    } finally {
      setPendingId(null)
    }
  }

  function handleManage(label: string) {
    show(`${label} settings opened`, "success")
  }

  async function handleGoAffProManage() {
    setGoaffproSyncing(true)

    try {
      const res = await fetch("/api/settings/integrations/goaffpro/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to sync GoAffPro")

      invalidateInfluencerDerivedCaches(brandId)
      show(
        data.influencersUpdated === 0
          ? "GoAffPro synced: no influencers are linked to a GoAffPro affiliate yet"
          : `GoAffPro synced: ${data.ordersSynced} new orders, clicks updated for ${data.influencersUpdated} influencers`,
        "success"
      )
    } catch (err: any) {
      show(err.message || "Failed to sync GoAffPro", "error")
    } finally {
      setGoaffproSyncing(false)
    }
  }

  // "Sync now" — the on-demand backstop for the Shopify pull-sync. Webhooks
  // are the primary path; this exists because Vercel's Hobby plan (this
  // project's current tier) rejects any cron schedule finer than daily, so
  // there's no scheduled job doing this automatically (see the header of
  // app/api/cron/shopify-sync/route.ts for the full explanation).
  async function handleShopifyManage() {
    setShopifySyncing(true)
    try {
      const res = await fetch("/api/settings/integrations/shopify/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to sync Shopify orders")

      setIntegrations((prev) => ({
        ...prev,
        shopify: { ...prev.shopify, unmatchedOrders: data.unmatched },
      }))
      show(
        `Shopify synced: ${data.ordersSynced} orders (${data.matched} matched, ${data.unmatched} unmatched)` +
          (data.complete === false ? ". More orders remain — click Sync now again to continue." : ""),
        "success"
      )
    } catch (err: any) {
      show(err.message || "Failed to sync Shopify orders", "error")
    } finally {
      setShopifySyncing(false)
    }
  }

  return (
    <div className="max-w-3xl px-4 py-5 sm:px-6 sm:py-6 md:px-9 md:py-7">
      {/* Toast */}
      {toast && (
        <div
          className={cn(
            "fixed top-5 right-6 z-[9999] rounded-[10px] px-[18px] py-[10px] text-[13px] font-medium text-white shadow-lg",
            toast.type === "success" ? "bg-[#1FAE5B]" : "bg-[#E24B4A]"
          )}
        >
          {toast.message}
        </div>
      )}

      <div className="mb-1 text-[18px] font-semibold text-[#1E1E1E]">Integrations</div>
      <div className="mb-6 text-xs text-[#888]">
        Connect tools to automate your influencer workflow
      </div>

      {/* Affiliate & commission tools */}
      <SettingsCard
        icon={<Link2 className="h-4 w-4 text-[#1FAE5B]" strokeWidth={1.5} />}
        title="Affiliate & commission tools"
        desc="Auto-generate affiliate links and discount codes per influencer"
      >
        <div className="flex flex-col gap-2.5">
          <IntegrationRow
            logo={<BrandLogo domain="goaffpro.com" />}
            logoBg="#f0f6fc"
            name="GoAffPro"
            desc="Affiliate program management and commission tracking"
            connected={integrations.goaffpro.connected}
            loading={pendingId === "goaffpro" || loading || goaffproSyncing}
            onConnect={() => handleConnect("goaffpro", "GoAffPro")}
            onDisconnect={() => handleDisconnect("goaffpro", "GoAffPro")}
            onManage={handleGoAffProManage}
            manageLabel={goaffproSyncing ? "Syncing…" : "Sync now"}
          />
          <IntegrationRow
            logo={<BrandLogo domain="uppromote.com" />}
            logoBg="#e6f9ee"
            name="UpPromote"
            desc="Affiliate links & discount codes per influencer"
            connected={integrations.uppromote.connected}
            loading={pendingId === "uppromote" || loading}
            comingSoon
            onConnect={() => handleConnect("uppromote", "UpPromote")}
            onDisconnect={() => handleDisconnect("uppromote", "UpPromote")}
            onManage={() => handleManage("UpPromote")}
          />
        </div>
      </SettingsCard>

      {/* E-commerce & revenue */}
      <SettingsCard
        icon={<ShoppingCart className="h-4 w-4 text-[#1FAE5B]" strokeWidth={1.5} />}
        title="E-commerce & revenue"
        desc="Sync sales and revenue data from your store"
      >
        <div className="flex flex-col gap-2.5">
          <IntegrationRow
            logo={<BrandLogo domain="shopify.com" />}
            logoBg="#f0faf5"
            name="Shopify"
            desc="Create orders and auto-advance Post Tracker from Shopify fulfillment"
            connected={integrations.shopify.connected}
            loading={pendingId === "shopify" || loading || shopifySyncing}
            onConnect={() => handleConnect("shopify", "Shopify")}
            onDisconnect={() => handleDisconnect("shopify", "Shopify")}
            onManage={handleShopifyManage}
            manageLabel={shopifySyncing ? "Syncing…" : "Sync now"}
          />
          {integrations.shopify.connected && (integrations.shopify.unmatchedOrders ?? 0) > 0 && (
            <div className="px-1 text-[11px] text-[#888]">
              {integrations.shopify.unmatchedOrders} unmatched Shopify order
              {integrations.shopify.unmatchedOrders === 1 ? "" : "s"} — placed outside Post Tracker with no matching discount code.
            </div>
          )}
          <IntegrationRow
            logo={<BrandLogo domain="woocommerce.com" />}
            logoBg="#fff8e1"
            name="WooCommerce"
            desc="Connect your WordPress store for order and revenue tracking"
            connected={integrations.woocommerce.connected}
            loading={pendingId === "woocommerce" || loading}
            comingSoon
            onConnect={() => handleConnect("woocommerce", "WooCommerce")}
            onDisconnect={() => handleDisconnect("woocommerce", "WooCommerce")}
            onManage={() => handleManage("WooCommerce")}
          />
        </div>
      </SettingsCard>

      {/* Storage */}
      <SettingsCard
        icon={<FolderOpen className="h-4 w-4 text-[#1FAE5B]" strokeWidth={1.5} />}
        title="Storage"
        desc="Save content files and snapshots from influencer posts"
      >
        <IntegrationRow
          logo={<BrandLogo src="https://ssl.gstatic.com/images/branding/product/2x/drive_2020q4_48dp.png" />}
          logoBg="#e8f0fe"
          name="Google Drive"
          desc={
            integrations.gdrive.connected && integrations.gdrive.connectedAs
              ? `Post Tracker content is saved to ${integrations.gdrive.folderName ? `"${integrations.gdrive.folderName}" in ` : ""}${integrations.gdrive.connectedAs}'s Drive`
              : "Save detected post videos to your own Google Drive instead of Instroom storage"
          }
          connected={integrations.gdrive.connected}
          loading={pendingId === "gdrive" || loading}
          onConnect={() => handleConnect("gdrive", "Google Drive")}
          onDisconnect={() => handleDisconnect("gdrive", "Google Drive")}
          onManage={() => window.open(integrations.gdrive.folderUrl ?? "https://drive.google.com", "_blank", "noopener")}
          manageLabel="Open folder"
          extraAction={{ label: "Choose folder", onClick: handleChooseDriveFolder }}
        />
      </SettingsCard>

      <Dialog open={goaffproModalOpen} onOpenChange={setGoaffproModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Connect GoAffPro</DialogTitle>
            <DialogDescription>
              Paste the Access Token from your own GoAffPro account (Settings → Developer →
              Access Tokens). Each brand connects its own GoAffPro store.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1.5">
              <Label className="text-[11px] font-semibold tracking-wide text-[#555]">
                Access Token
              </Label>
              <Input
                type="password"
                placeholder="Paste your GoAffPro access token"
                value={goaffproAccessToken}
                onChange={(e) => setGoaffproAccessToken(e.target.value)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label className="text-[11px] font-semibold tracking-wide text-[#555]">
                Webhook Signature Secret (optional)
              </Label>
              <Input
                type="password"
                placeholder="Only if your GoAffPro plan supports webhooks"
                value={goaffproWebhookSecret}
                onChange={(e) => setGoaffproWebhookSecret(e.target.value)}
              />
              <div className="text-[11px] text-[#888]">
                Leave empty to sync with the <strong>Sync now</strong> button after connecting.
                If your GoAffPro plan supports webhooks, create one in GoAffPro (Settings →
                Developer → Webhooks) pointing to the URL below with topic <code>orders/after</code>,
                then paste the resulting signature secret here so new orders sync in real time.
                Clicks always come from Sync now.
              </div>
              {goaffproWebhookUrl && (
                <Input readOnly value={goaffproWebhookUrl} className="text-[11px]" />
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setGoaffproModalOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-[#1FAE5B] text-white hover:bg-[#0F6B3E]"
              onClick={handleGoAffProConnectSubmit}
              disabled={pendingId === "goaffpro"}
            >
              {pendingId === "goaffpro" ? "Connecting…" : "Connect"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={shopifyModalOpen} onOpenChange={setShopifyModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Connect Shopify</DialogTitle>
            <DialogDescription>
              Shopify stores connect from Shopify itself. It takes a minute.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4 py-2">
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-[13px] text-[#333]">
              <li>Install the Instroom app on your Shopify store.</li>
              <li>In your Shopify admin, open <strong>Apps → Instroom</strong> and click <strong>Link to your Instroom workspace</strong>.</li>
              <li>Sign in here if asked, choose this workspace, and confirm.</li>
            </ol>

            <div className="rounded-lg bg-[#fff8e1] px-3 py-2 text-[11px] text-[#854F0B]">
              Auto-advancing a card to In-Transit / Delivered depends on Shopify recognizing your
              carrier&rsquo;s tracking info. Fulfilling without a tracked carrier may need a manual
              nudge the rest of the way — this automates the common path, it doesn&rsquo;t replace
              the board.
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShopifyModalOpen(false)}>
              Close
            </Button>
            {SHOPIFY_INSTALL_URL && (
              <Button asChild className="bg-[#1FAE5B] text-white hover:bg-[#0F6B3E]">
                <a href={SHOPIFY_INSTALL_URL} target="_blank" rel="noopener noreferrer">
                  Install Instroom on Shopify
                </a>
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default function IntegrationsPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <IntegrationsContent />
    </Suspense>
  )
}

// ── Shared subcomponents ──────────────────────────────────────────

function SettingsCard({
  icon,
  title,
  desc,
  children,
}: {
  icon: React.ReactNode
  title: string
  desc: string
  children: React.ReactNode
}) {
  return (
    <div className="mb-4 overflow-hidden rounded-xl border-[0.5px] border-black/[0.08] bg-white">
      <div className="flex items-start gap-3 border-b-[0.5px] border-black/[0.07] px-5 py-4">
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[9px] bg-[#f0faf5]">
          {icon}
        </div>
        <div>
          <div className="text-[13px] font-semibold text-[#1E1E1E]">{title}</div>
          <div className="mt-0.5 text-[11px] text-[#888]">{desc}</div>
        </div>
      </div>
      <div className="p-5">{children}</div>
    </div>
  )
}

function IntegrationRow({
  logo,
  logoBg,
  name,
  tag,
  desc,
  connected,
  connectedLabel = "Connected",
  disconnectedLabel = "Not connected",
  connectLabel = "Connect",
  manageLabel = "Manage",
  extraAction,
  loading,
  comingSoon = false,
  onConnect,
  onDisconnect,
  onManage,
}: {
  logo: React.ReactNode
  logoBg: string
  name: string
  tag?: string
  desc: string
  connected: boolean
  connectedLabel?: string
  disconnectedLabel?: string
  connectLabel?: string
  manageLabel?: string
  /** One more button beside Manage while connected. */
  extraAction?: { label: string; onClick: () => void }
  loading?: boolean
  comingSoon?: boolean
  onConnect: () => void
  onDisconnect: () => void
  onManage: () => void
}) {
  return (
    <div
      className={cn(
        "flex flex-col sm:flex-row sm:items-center gap-3.5 rounded-[10px] border-[0.5px] px-4 py-3.5",
        connected
          ? "border-[#9ed4b8] bg-[#f0faf5]"
          : comingSoon
          ? "border-black/[0.07] bg-[#fafafa]"
          : "border-black/[0.09] bg-white"
      )}
    >
      <div className="flex items-center gap-3.5 sm:contents">
      <div
        className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[10px]"
        style={{ background: comingSoon && !connected ? "#f0f0ee" : logoBg, opacity: comingSoon && !connected ? 0.6 : 1 }}
      >
        {logo}
      </div>

      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold text-[#1E1E1E]">
          {name}
          {tag && (
            <Badge
              variant="outline"
              className="ml-1.5 rounded-full border-none bg-[#fff8e1] px-[7px] py-[2px] text-[10px] font-semibold text-[#854F0B]"
            >
              {tag}
            </Badge>
          )}
        </div>
        <div className="mt-0.5 text-[11px] text-[#888]">{desc}</div>
      </div>
      </div>

      <div className="flex flex-shrink-0 flex-wrap items-center gap-1.5">
        {connected ? (
          <>
            <Badge
              variant="outline"
              className="gap-1.5 rounded-full border-none bg-[#e6f9ee] px-[9px] py-[3px] text-[10px] font-semibold text-[#0F6B3E]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#1FAE5B]" />
              {connectedLabel}
            </Badge>
            {extraAction && (
              <Button
                size="sm"
                variant="outline"
                className="h-auto rounded-lg border-black/15 px-3 py-1.5 text-[11px] font-medium text-[#555] hover:bg-[#f7f9f8]"
                onClick={extraAction.onClick}
                disabled={loading}
              >
                {extraAction.label}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-auto rounded-lg border-black/15 px-3 py-1.5 text-[11px] font-medium text-[#555] hover:bg-[#f7f9f8]"
              onClick={onManage}
              disabled={loading}
            >
              {manageLabel}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-auto rounded-lg border-[#E24B4A]/30 bg-transparent px-2.5 py-1.5 text-[11px] font-medium text-[#E24B4A] hover:bg-[#fdecea]"
              onClick={onDisconnect}
              disabled={loading}
            >
              {loading ? "…" : "Disconnect"}
            </Button>
          </>
        ) : comingSoon ? (
          <Badge
            variant="outline"
            className="gap-1.5 rounded-full border-none bg-[#f0f0ee] px-[10px] py-[4px] text-[10px] font-semibold text-[#999]"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#ccc]" />
            Coming soon
          </Badge>
        ) : (
          <>
            <Badge
              variant="outline"
              className="gap-1.5 rounded-full border-none bg-[#f0f0ee] px-[9px] py-[3px] text-[10px] font-semibold text-[#888]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#ccc]" />
              {disconnectedLabel}
            </Badge>
            <Button
              size="sm"
              className="h-auto rounded-lg bg-[#1FAE5B] px-3.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#0F6B3E]"
              onClick={onConnect}
              disabled={loading}
            >
              {loading ? "…" : connectLabel}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}