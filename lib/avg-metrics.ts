// 0 means not fetched.

type Num = number | string | null | undefined

const hasAvg = (n: Num) => Number(n) > 0

export function fmtAvg(n: Num): string {
  if (!hasAvg(n)) return "—"
  const v = Number(n)
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(1) + "M"
  if (v >= 1_000) return (v / 1_000).toFixed(1) + "K"
  return String(Math.round(v))
}

export const avgsMissing = (...values: Num[]) => !values.some(hasAvg)

export const AVG_MISSING_NOTE = "Not fetched yet"
