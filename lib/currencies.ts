// ─── Currencies (INS-044) ─────────────────────────────────────────────────────
// The full ISO 4217 list for the Paid fee: USD and EUR first, then every other
// currency A–Z. Names come from the browser (Intl.DisplayNames), so the list
// needs no upkeep. Client-safe.

export const PINNED_CURRENCIES = ["USD", "EUR"] as const

// Fallback when Intl.supportedValuesOf isn't available (older browsers/Node).
const FALLBACK = [
  "AED","AFN","ALL","AMD","ANG","AOA","ARS","AUD","AWG","AZN","BAM","BBD","BDT","BGN","BHD","BIF","BMD","BND","BOB","BRL",
  "BSD","BTN","BWP","BYN","BZD","CAD","CDF","CHF","CLP","CNY","COP","CRC","CUP","CVE","CZK","DJF","DKK","DOP","DZD","EGP",
  "ERN","ETB","EUR","FJD","FKP","GBP","GEL","GHS","GIP","GMD","GNF","GTQ","GYD","HKD","HNL","HTG","HUF","IDR","ILS","INR",
  "IQD","IRR","ISK","JMD","JOD","JPY","KES","KGS","KHR","KMF","KPW","KRW","KWD","KYD","KZT","LAK","LBP","LKR","LRD","LSL",
  "LYD","MAD","MDL","MGA","MKD","MMK","MNT","MOP","MRU","MUR","MVR","MWK","MXN","MYR","MZN","NAD","NGN","NIO","NOK","NPR",
  "NZD","OMR","PAB","PEN","PGK","PHP","PKR","PLN","PYG","QAR","RON","RSD","RUB","RWF","SAR","SBD","SCR","SDG","SEK","SGD",
  "SHP","SLE","SOS","SRD","SSP","STN","SVC","SYP","SZL","THB","TJS","TMT","TND","TOP","TRY","TTD","TWD","TZS","UAH","UGX",
  "USD","UYU","UZS","VES","VND","VUV","WST","XAF","XCD","XOF","XPF","YER","ZAR","ZMW","ZWL",
]

function allCodes(): string[] {
  try {
    const fn = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf
    const list = fn ? fn("currency") : null
    if (list && list.length > 50) return list
  } catch { /* fall through */ }
  return FALLBACK
}

let names: Intl.DisplayNames | null = null
export function currencyName(code: string): string {
  try {
    names ??= new Intl.DisplayNames(["en"], { type: "currency" })
    return names.of(code) ?? code
  } catch {
    return code
  }
}

export type CurrencyOption = { code: string; name: string }

let cached: { pinned: CurrencyOption[]; rest: CurrencyOption[] } | null = null
/** USD and EUR, then every other currency A–Z by code. */
export function currencyOptions(): { pinned: CurrencyOption[]; rest: CurrencyOption[] } {
  if (cached) return cached
  const pinned = PINNED_CURRENCIES.map((code) => ({ code, name: currencyName(code) }))
  const rest = Array.from(new Set(allCodes().map((c) => c.toUpperCase())))
    .filter((c) => !(PINNED_CURRENCIES as readonly string[]).includes(c))
    .sort()
    .map((code) => ({ code, name: currencyName(code) }))
  cached = { pinned, rest }
  return cached
}

export const isCurrencyCode = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Z]{3}$/.test(v)

/** The workspace currency from Settings › Preferences, e.g. "PHP (₱)" → "PHP". */
export function currencyFromPreference(display: string | null | undefined): string {
  const code = String(display ?? "").trim().slice(0, 3).toUpperCase()
  return isCurrencyCode(code) ? code : "USD"
}

/** "$500", "€500", "₱25,000" — falls back to "500 XYZ". */
export function formatMoney(amount: number, currency: string | null | undefined): string {
  const code = isCurrencyCode(currency) ? currency : "USD"
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: code, maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(amount)
  } catch {
    return `${amount.toLocaleString()} ${code}`
  }
}
