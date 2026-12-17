import "server-only"

// ─── TikTok Login Kit + Display API client ───────────────────────────────────
// Server-only. A creator signs in with TikTok (Login Kit for Web) and allows
// Instroom to read their profile, stats and public videos (Display API).
// Docs: developers.tiktok.com/docs/en/display-api-get-started
//
// Required env vars:
//   TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET  (developer portal → app → Credentials)
//   ENCRYPTION_KEY                          (tokens are stored encrypted, lib/crypto)
// The redirect URI registered in the portal must be exactly
//   <app base url>/api/tiktok/callback
//
// Token lifetimes (per TikTok's docs): access token ~2 hours, refresh token
// ~180 days. The refresh token ROTATES: every refresh returns a new one and the
// old one stops working at once, so the new one is saved before anything else.
//
// Calls return a discriminated result rather than throwing, like
// lib/scrapecreators.ts, so a TikTok outage never fails the surrounding request.

import { prisma } from "@/lib/prisma"
import { encrypt, decrypt } from "@/lib/crypto"

const AUTHORIZE_URL = "https://www.tiktok.com/v2/auth/authorize/"
const API_BASE = "https://open.tiktokapis.com"
const TIMEOUT_MS = 20_000
/** Refresh when fewer than this many ms of access-token life remain. */
const REFRESH_MARGIN_MS = 5 * 60_000
const LOG = "[tiktok-display]"

/** Scopes the app must have approved in the portal (Login Kit + Display API). */
export const TIKTOK_SCOPES = [
  "user.info.basic",
  "user.info.profile",
  "user.info.stats",
  "video.list",
] as const

const USER_FIELDS = [
  "open_id",
  "avatar_url",
  "display_name",
  "username",
  "bio_description",
  "is_verified",
  "follower_count",
  "following_count",
  "likes_count",
  "video_count",
].join(",")

const VIDEO_FIELDS = [
  "id",
  "create_time",
  "cover_image_url",
  "share_url",
  "video_description",
  "title",
  "duration",
  "like_count",
  "comment_count",
  "share_count",
  "view_count",
].join(",")

export type TikTokResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string }

export interface TikTokTokens {
  access_token: string
  refresh_token: string
  expires_in: number
  refresh_expires_in: number
  open_id: string
  scope: string
}

export interface TikTokUser {
  open_id: string
  avatar_url?: string
  display_name?: string
  username?: string
  bio_description?: string
  is_verified?: boolean
  follower_count?: number
  following_count?: number
  likes_count?: number
  video_count?: number
}

export interface TikTokDisplayVideo {
  id: string
  create_time: number
  cover_image_url?: string
  share_url?: string
  video_description?: string
  title?: string
  duration?: number
  like_count?: number
  comment_count?: number
  share_count?: number
  view_count?: number
}

/* ── Config ───────────────────────────────────────────────────────────────── */

function credentials(): { key: string; secret: string } | null {
  const key = process.env.TIKTOK_CLIENT_KEY
  const secret = process.env.TIKTOK_CLIENT_SECRET
  return key && secret ? { key, secret } : null
}

export function isTikTokConfigured(): boolean {
  return credentials() !== null
}

export function tiktokRedirectUri(baseUrl: string): string {
  return `${baseUrl.replace(/\/$/, "")}/api/tiktok/callback`
}

/** The TikTok consent page URL. `state` must be checked on the callback. */
export function buildAuthorizeUrl(state: string, redirectUri: string): string {
  const creds = credentials()
  if (!creds) throw new Error("TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET are not configured")
  const params = new URLSearchParams({
    client_key: creds.key,
    scope: TIKTOK_SCOPES.join(","),
    response_type: "code",
    redirect_uri: redirectUri,
    state,
    // Always show the consent screen, so a creator signed in to a different
    // TikTok account on this browser can see which one they are connecting.
    disable_auto_auth: "1",
  })
  return `${AUTHORIZE_URL}?${params.toString()}`
}

/* ── Transport ────────────────────────────────────────────────────────────── */

async function oauthPost<T>(path: string, body: Record<string, string>): Promise<TikTokResult<T>> {
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-cache" },
      body: new URLSearchParams(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || json.error) {
      console.error(`${LOG} ${path} failed`, res.status, json.error, json.log_id)
      return { ok: false, error: json.error_description || json.error || `HTTP ${res.status}`, code: json.error }
    }
    return { ok: true, data: json as T }
  } catch (err) {
    const e = err as Error
    console.error(`${LOG} ${path} network error`, e?.name, e?.message)
    return { ok: false, error: "Could not reach TikTok", code: "network_error" }
  }
}

async function apiCall<T>(
  method: "GET" | "POST",
  path: string,
  accessToken: string,
  fields: string,
  body?: unknown,
): Promise<TikTokResult<T>> {
  try {
    const res = await fetch(`${API_BASE}${path}?fields=${encodeURIComponent(fields)}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const json = await res.json().catch(() => ({}))
    const code: string | undefined = json?.error?.code
    if (!res.ok || (code && code !== "ok")) {
      console.error(`${LOG} ${path} failed`, res.status, code, json?.error?.log_id)
      return { ok: false, error: json?.error?.message || `HTTP ${res.status}`, code: code ?? `http_${res.status}` }
    }
    return { ok: true, data: json.data as T }
  } catch (err) {
    const e = err as Error
    console.error(`${LOG} ${path} network error`, e?.name, e?.message)
    return { ok: false, error: "Could not reach TikTok", code: "network_error" }
  }
}

/* ── OAuth ────────────────────────────────────────────────────────────────── */

export async function exchangeCode(code: string, redirectUri: string): Promise<TikTokResult<TikTokTokens>> {
  const creds = credentials()
  if (!creds) return { ok: false, error: "TikTok is not configured", code: "not_configured" }
  return oauthPost<TikTokTokens>("/v2/oauth/token/", {
    client_key: creds.key,
    client_secret: creds.secret,
    code,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
  })
}

async function refreshTokens(refreshToken: string): Promise<TikTokResult<TikTokTokens>> {
  const creds = credentials()
  if (!creds) return { ok: false, error: "TikTok is not configured", code: "not_configured" }
  return oauthPost<TikTokTokens>("/v2/oauth/token/", {
    client_key: creds.key,
    client_secret: creds.secret,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  })
}

export async function revokeToken(accessToken: string): Promise<TikTokResult<unknown>> {
  const creds = credentials()
  if (!creds) return { ok: false, error: "TikTok is not configured", code: "not_configured" }
  return oauthPost("/v2/oauth/revoke/", {
    client_key: creds.key,
    client_secret: creds.secret,
    token: accessToken,
  })
}

/** Encrypted token columns for a TikTokConnection create/update. */
export function tokenColumns(t: TikTokTokens) {
  const now = Date.now()
  return {
    access_token: encrypt(t.access_token),
    refresh_token: encrypt(t.refresh_token),
    access_expires_at: new Date(now + t.expires_in * 1000),
    refresh_expires_at: new Date(now + t.refresh_expires_in * 1000),
    scope: t.scope ?? "",
  }
}

/* ── Display API ──────────────────────────────────────────────────────────── */

export async function fetchUserInfo(accessToken: string): Promise<TikTokResult<TikTokUser>> {
  const res = await apiCall<{ user: TikTokUser }>("GET", "/v2/user/info/", accessToken, USER_FIELDS)
  return res.ok ? { ok: true, data: res.data.user } : res
}

/** Newest first. Up to 20 per page; pass the returned cursor for the next page. */
export async function fetchVideoPage(
  accessToken: string,
  opts: { cursor?: number; maxCount?: number } = {},
): Promise<TikTokResult<{ videos: TikTokDisplayVideo[]; cursor: number; has_more: boolean }>> {
  const body: Record<string, number> = { max_count: Math.min(Math.max(opts.maxCount ?? 20, 1), 20) }
  if (opts.cursor) body.cursor = opts.cursor
  const res = await apiCall<{ videos?: TikTokDisplayVideo[]; cursor: number; has_more: boolean }>(
    "POST", "/v2/video/list/", accessToken, VIDEO_FIELDS, body,
  )
  return res.ok ? { ok: true, data: { ...res.data, videos: res.data.videos ?? [] } } : res
}

/* ── Stored connections ───────────────────────────────────────────────────── */

/**
 * A usable access token for this influencer's connection, refreshed (and the
 * rotated refresh token saved) when it is close to expiry. Returns an error
 * result when the creator has to connect again.
 */
export async function getValidAccessToken(influencerId: string): Promise<TikTokResult<string>> {
  const conn = await prisma.tikTokConnection.findUnique({ where: { influencer_id: influencerId } })
  if (!conn) return { ok: false, error: "TikTok is not connected", code: "not_connected" }

  let access: string
  let refresh: string
  try {
    access = decrypt(conn.access_token)
    refresh = decrypt(conn.refresh_token)
  } catch {
    // Saved under another ENCRYPTION_KEY (e.g. localhost vs Vercel sharing one DB).
    return { ok: false, error: "Saved TikTok tokens can't be read here — reconnect TikTok", code: "decrypt_failed" }
  }

  if (conn.access_expires_at.getTime() - Date.now() > REFRESH_MARGIN_MS) return { ok: true, data: access }

  if (conn.refresh_expires_at.getTime() <= Date.now()) {
    await markError(conn.id, "Authorization expired — the creator needs to reconnect")
    return { ok: false, error: "TikTok authorization expired — ask the creator to reconnect", code: "refresh_expired" }
  }

  const refreshed = await refreshTokens(refresh)
  if (!refreshed.ok) {
    await markError(conn.id, refreshed.error)
    return refreshed
  }
  await prisma.tikTokConnection.update({
    where: { id: conn.id },
    data: { ...tokenColumns(refreshed.data), last_error: null },
  })
  return { ok: true, data: refreshed.data.access_token }
}

async function markError(id: string, message: string) {
  await prisma.tikTokConnection
    .update({ where: { id }, data: { last_error: message.slice(0, 255) } })
    .catch(() => {})
}

/** Averages over the most recent videos, for the Influencer avg_* columns. */
function averages(videos: TikTokDisplayVideo[]) {
  if (!videos.length) return null
  const avg = (k: "like_count" | "comment_count" | "view_count") =>
    Math.round(videos.reduce((s, v) => s + (v[k] ?? 0), 0) / videos.length)
  return { avg_likes: avg("like_count"), avg_comments: avg("comment_count"), avg_views: avg("view_count") }
}

export interface TikTokSyncResult {
  user: TikTokUser
  videos: TikTokDisplayVideo[]
}

/**
 * Pull the creator's profile, stats and latest videos from TikTok, and write
 * the verified numbers onto the Influencer (followers, avatar, bio, averages,
 * engagement rate over the last 20 videos).
 */
export async function syncTikTokConnection(influencerId: string): Promise<TikTokResult<TikTokSyncResult>> {
  const token = await getValidAccessToken(influencerId)
  if (!token.ok) return token

  const [user, page] = await Promise.all([fetchUserInfo(token.data), fetchVideoPage(token.data, { maxCount: 20 })])
  if (!user.ok) {
    await prisma.tikTokConnection
      .update({ where: { influencer_id: influencerId }, data: { last_error: user.error.slice(0, 255) } })
      .catch(() => {})
    return user
  }
  const videos = page.ok ? page.data.videos : []
  const avgs = averages(videos)
  const followers = user.data.follower_count ?? 0
  const engagement =
    avgs && followers > 0 ? ((avgs.avg_likes + avgs.avg_comments) / followers) * 100 : null

  await prisma.$transaction([
    prisma.influencer.update({
      where: { id: influencerId },
      data: {
        follower_count: followers,
        ...(user.data.avatar_url ? { profile_image_url: user.data.avatar_url } : {}),
        ...(user.data.bio_description ? { bio: user.data.bio_description } : {}),
        ...(avgs ? { ...avgs, avg_lookup_at: new Date() } : {}),
        ...(engagement !== null ? { engagement_rate: engagement.toFixed(2) } : {}),
      },
    }),
    prisma.tikTokConnection.update({
      where: { influencer_id: influencerId },
      data: {
        username: user.data.username ?? undefined,
        display_name: user.data.display_name ?? undefined,
        avatar_url: user.data.avatar_url ?? undefined,
        last_synced_at: new Date(),
        last_error: page.ok ? null : `Videos: ${page.error}`.slice(0, 255),
      },
    }),
  ])

  return { ok: true, data: { user: user.data, videos } }
}
