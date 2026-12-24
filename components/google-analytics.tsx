"use client"

import Script from "next/script"
import { useEffect } from "react"
import { useSession } from "next-auth/react"
import { GA_ID, trackEvent } from "@/lib/analytics"

export function GoogleAnalytics() {
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`} strategy="afterInteractive" />
      <Script id="ga4" strategy="afterInteractive">
        {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${GA_ID}');`}
      </Script>
    </>
  )
}

/** sign_up for a first Google sign-in (email sign-ups fire in the form). */
export function GoogleSignUpTracker() {
  const { data: session } = useSession()
  const user = session?.user as { id?: string; isNewUser?: boolean } | undefined

  useEffect(() => {
    if (!user?.id || !user.isNewUser) return
    const key = `instroom_signup_tracked_${user.id}`
    if (localStorage.getItem(key)) return
    localStorage.setItem(key, "1")
    trackEvent("sign_up", { method: "google" })
  }, [user?.id, user?.isNewUser])

  return null
}
