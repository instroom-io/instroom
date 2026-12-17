// Public page a creator opens from the link a brand sent them. It explains
// what Instroom will read, then hands off to /api/tiktok/authorize, and shows
// the result when TikTok sends them back (?status=connected|error).

import type { Metadata } from "next"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { verifyConnectToken } from "@/lib/tiktok-connect-link"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Connect your TikTok · Instroom", robots: { index: false } }

const ERRORS: Record<string, string> = {
  invalid_link: "This link is invalid or has expired. Ask the brand to send you a new one.",
  denied: "You cancelled the TikTok sign-in. Nothing was connected.",
  session_expired: "The sign-in took too long or was opened in another browser. Please open your link again.",
  not_configured: "TikTok connections aren't available right now. Please try again later.",
  missing_scopes: "Instroom needs every permission on the TikTok screen to read your stats. Please try again and leave them all on.",
  token_exchange_failed: "TikTok didn't complete the sign-in. Please try again.",
  profile_failed: "We couldn't read your TikTok profile. Please try again.",
  save_failed: "Something went wrong saving your connection. Please try again.",
  tiktok_error: "TikTok reported an error. Please try again.",
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-muted/30 px-4">
      <div className="w-full max-w-md rounded-xl border bg-background p-8 shadow-sm text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/instroom-wordmark.png" alt="Instroom" className="mx-auto h-8 mb-6" />
        {children}
      </div>
    </main>
  )
}

const buttonClass =
  "inline-flex w-full items-center justify-center rounded-md bg-black px-4 py-2.5 text-sm font-medium text-white hover:bg-black/85"

export default async function ConnectTikTokPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const sp = await searchParams

  if (sp.status === "connected") {
    return (
      <Shell>
        <h1 className="text-xl font-semibold mb-2">TikTok connected</h1>
        <p className="text-sm text-muted-foreground">
          {sp.u ? <>@{sp.u} is now connected. </> : null}
          The brand can now see your verified follower count and your public videos&apos; stats. You can close this
          page.
        </p>
        <p className="mt-6 text-xs text-muted-foreground">
          You can remove access at any time in the TikTok app under Settings → Security → Apps and services.
        </p>
      </Shell>
    )
  }

  if (sp.status === "error") {
    const message =
      sp.reason === "wrong_account"
        ? `You signed in as @${sp.got || "another account"}, but this link is for @${sp.want}. Switch to @${sp.want} in TikTok and open your link again.`
        : ERRORS[sp.reason ?? ""] ?? "Something went wrong. Please try again."
    return (
      <Shell>
        <h1 className="text-xl font-semibold mb-2">TikTok wasn&apos;t connected</h1>
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md p-3 text-left">{message}</p>
      </Shell>
    )
  }

  const link = verifyConnectToken(sp.t)
  const [influencer, brand] = link
    ? await Promise.all([
        prisma.influencer.findUnique({ where: { id: link.i }, select: { handle: true } }),
        prisma.brand.findUnique({ where: { id: link.b }, select: { name: true } }),
      ])
    : [null, null]

  if (!link || !influencer) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold mb-2">Link expired</h1>
        <p className="text-sm text-muted-foreground">{ERRORS.invalid_link}</p>
      </Shell>
    )
  }

  const handle = influencer.handle.replace(/^@/, "")
  return (
    <Shell>
      <h1 className="text-xl font-semibold mb-2">Connect your TikTok</h1>
      <p className="text-sm text-muted-foreground mb-5">
        {brand?.name ?? "A brand"} uses Instroom to manage its creator collaborations and has asked you to connect{" "}
        <strong>@{handle}</strong>.
      </p>
      <div className="text-left text-sm rounded-md border bg-muted/40 p-4 mb-6">
        <p className="font-medium mb-2">Instroom will be able to read:</p>
        <ul className="list-disc pl-5 space-y-1 text-muted-foreground">
          <li>Your profile: name, username, picture and bio</li>
          <li>Your follower, following, like and video counts</li>
          <li>Your public videos and their views, likes, comments and shares</li>
        </ul>
        <p className="mt-3 text-muted-foreground">
          Instroom can&apos;t post, comment, message or see anything private.
        </p>
      </div>
      <a href={`/api/tiktok/authorize?t=${encodeURIComponent(sp.t!)}`} className={buttonClass}>
        Continue with TikTok
      </a>
      <p className="mt-4 text-xs text-muted-foreground">
        By continuing you agree to Instroom&apos;s <Link href="/terms-of-service" className="underline">Terms</Link>{" "}
        and <Link href="/privacy" className="underline">Privacy Policy</Link>.
      </p>
    </Shell>
  )
}
