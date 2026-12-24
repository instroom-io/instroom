// GA4. No personal data in events.
export const GA_ID = process.env.NEXT_PUBLIC_GA_ID || "G-06ESEG5MT8"

type Gtag = (...args: unknown[]) => void

/** Sends a GA4 event; resolves once sent (max 1s) so a redirect can follow. */
export function trackEvent(name: string, params: Record<string, unknown> = {}): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve()
  const w = window as unknown as { gtag?: Gtag; dataLayer?: unknown[] }
  // Queue if the tag hasn't loaded yet.
  if (!w.gtag) {
    w.dataLayer = w.dataLayer || []
    // eslint-disable-next-line prefer-rest-params
    w.gtag = function () { w.dataLayer!.push(arguments) }
  }
  const gtag = w.gtag
  return new Promise((resolve) => {
    const done = () => resolve()
    setTimeout(done, 1000)
    gtag("event", name, { ...params, send_to: GA_ID, transport_type: "beacon", event_callback: done })
  })
}

function cookie(name: string) {
  if (typeof document === "undefined") return null
  const match = document.cookie.match(new RegExp(`(?:^|; )${name.replace(/[.$?*|{}()[\]\\/+^]/g, "\\$&")}=([^;]*)`))
  return match ? decodeURIComponent(match[1]) : null
}

/** GA client and session ids, so a server-side purchase joins this visit. */
export function gaIds(): { clientId: string | null; sessionId: string | null } {
  const ga = cookie("_ga")
  const clientId = ga ? ga.split(".").slice(-2).join(".") : null
  const gs = cookie(`_ga_${GA_ID.replace(/^G-/, "")}`)
  // GS1.1.<session>.… or GS2.1.s<session>$o…
  const sessionId = gs ? gs.split(".")[2]?.replace(/^s/, "").split("$")[0] || null : null
  return { clientId, sessionId }
}
