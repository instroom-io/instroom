// The extension's profile lookup, made by the server so credits are enforced.

import "server-only"

const TIMEOUT_MS = 25_000

export type LookupResult =
  | { ok: true; profile: Record<string, unknown> }
  | { ok: false; status: number; code: string; error: string }

export async function fetchExtensionProfile(platform: string, handle: string): Promise<LookupResult> {
  const base = (process.env.INSTROOM_API_BASE_URL || process.env.NEXT_PUBLIC_INSTROOM_API_BASE_URL || "")
    .trim()
    .replace(/\/+$/, "")
  const failed = {
    ok: false as const,
    status: 502,
    code: "lookup_failed",
    error: "Couldn't fetch this profile. Your credit was not used.",
  }
  if (!base) {
    console.error("[extension] INSTROOM_API_BASE_URL is not set")
    return failed
  }

  const name = encodeURIComponent(handle)
  const path = platform === "tiktok" ? `/${name}/tiktok` : `/v2/${name}/instagram`
  try {
    const res = await fetch(base + path, {
      headers: process.env.INSTROOM_API_KEY ? { "x-instroom-key": process.env.INSTROOM_API_KEY } : {},
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    })
    const notFound = {
      ok: false as const,
      status: 404,
      code: "profile_not_found",
      error: "This profile wasn't found or is private. Your credit was not used.",
    }
    if (res.status === 404) return notFound
    if (!res.ok) {
      console.error(`[extension] lookup ${platform} failed: ${res.status}`)
      return failed
    }
    const profile = (await res.json()) as Record<string, unknown>
    // The TikTok service answers 200 with placeholders for unknown accounts.
    if (platform === "tiktok" && (!profile.username || profile.username === "Not Available")) return notFound
    return { ok: true, profile }
  } catch (error) {
    console.error(`[extension] lookup ${platform} failed:`, error instanceof Error ? error.message : error)
    return failed
  }
}
