// /extension/pro — buy or manage Extension Pro. proxy.ts requires a session.

import type { Metadata } from "next"
import { getServerSession } from "next-auth"
import { redirect } from "next/navigation"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { getExtensionTier } from "@/lib/extension-credits"
import { isExtensionProOnSale } from "@/lib/polar"
import { ExtensionProCard } from "./extension-pro-card"

export const metadata: Metadata = {
  title: "Extension Pro | Instroom",
  robots: { index: false, follow: false },
}

export default async function ExtensionProPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string | string[] }>
}) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect("/login?callbackUrl=/extension/pro")

  const [tier, subscription, { checkout }] = await Promise.all([
    getExtensionTier(session.user.id),
    prisma.extensionSubscription.findUnique({
      where: { user_id: session.user.id },
      select: { ended_at: true, status: true },
    }),
    searchParams,
  ])

  return (
    <ExtensionProCard
      tier={tier}
      onSale={isExtensionProOnSale()}
      justPaid={checkout === "success"}
      endsAt={subscription?.ended_at?.toISOString() ?? null}
      hasBilling={!!subscription && subscription.status !== "canceled"}
    />
  )
}
