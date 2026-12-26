import "server-only"

// ─── GoHighLevel (GHL) contact sync ──────────────────────────────────────────
// Server-only. Credentials come from env vars and must never be imported
// into a client component. Uses GHL's v2 REST API (LeadConnector) "upsert
// contact" endpoint, keyed by email, so an existing GHL contact is updated
// in place instead of a duplicate being created.
//
// Required env vars:
//   GHL_API_KEY      — a Private Integration Token (or API key) with
//                       contacts and opportunities scopes (readonly + write)
//                       for the target sub-account.
//   GHL_LOCATION_ID  — the GHL location (sub-account) ID contacts are
//                       upserted into.
//
// If either is missing, upsertGhlContact() returns a soft failure instead of
// throwing — callers persist that as a "failed" sync status with the error
// message, never as a reason to fail the surrounding request.

const GHL_API_BASE = "https://services.leadconnectorhq.com"
const GHL_API_VERSION = "2021-07-28"
// GHL is a third party on the signup's critical path — never let a hung
// request stall the response indefinitely.
const GHL_TIMEOUT_MS = 10_000

/** Single prefix so every GHL failure is greppable in production logs. */
const LOG = "[ghl]"

export interface GhlContactInput {
  email: string
  name?: string | null
  phone?: string | null
  /** Free-form value for "What are you running?" — sent as a tag since we
   *  don't have a verified custom-field-ID mapping for this GHL location. */
  role?: string | null
  source?: string
  tags?: string[]
}

export interface GhlUpsertResult {
  success: boolean
  contactId?: string
  error?: string
}

function splitName(name?: string | null): { firstName?: string; lastName?: string } {
  const trimmed = (name || "").trim()
  if (!trimmed) return {}
  const [firstName, ...rest] = trimmed.split(/\s+/)
  return { firstName, lastName: rest.join(" ") || undefined }
}

// GHL bodies are untyped; every field used is checked where it's read.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

type GhlResponse = { status: number; ok: boolean; json: Json; raw: string }

class GhlError extends Error {}

/** One GHL call. Throws on missing config, timeout or network failure; HTTP errors are returned. */
async function ghlFetch(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<GhlResponse> {
  const res = await fetch(`${GHL_API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.GHL_API_KEY}`,
      Version: GHL_API_VERSION,
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
    signal: AbortSignal.timeout(GHL_TIMEOUT_MS),
  })
  const raw = await res.text()
  let json: Json = null
  try { json = raw ? JSON.parse(raw) : null } catch { /* non-JSON body: raw is kept for the error */ }
  return { status: res.status, ok: res.ok, json, raw }
}

function describe(what: string, res: GhlResponse) {
  const message = res.json?.message ?? res.json?.error ?? res.raw.slice(0, 300)
  return `${what} failed (HTTP ${res.status}): ${typeof message === "string" ? message : JSON.stringify(message)}`
}

function requireConfig(): string {
  const missing = [!process.env.GHL_API_KEY && "GHL_API_KEY", !process.env.GHL_LOCATION_ID && "GHL_LOCATION_ID"].filter(Boolean)
  // The most common production failure: the code ships but the env vars don't.
  if (missing.length) throw new GhlError(`${missing.join(", ")} is not configured`)
  return process.env.GHL_LOCATION_ID!
}

async function call(what: string, ...args: Parameters<typeof ghlFetch>): Promise<Json> {
  const res = await ghlFetch(...args)
  if (!res.ok) throw new GhlError(describe(what, res))
  return res.json
}

export function ghlErrorMessage(err: unknown): string {
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return `GHL request timed out after ${GHL_TIMEOUT_MS}ms`
  }
  return err instanceof Error ? err.message : "Unknown error calling GHL"
}

/** Adds tags and keeps the others. (`tags` on an upsert would replace them all.) */
export async function addGhlTags(contactId: string, tags: string[]) {
  await call("Adding tags", "POST", `/contacts/${contactId}/tags`, { tags })
}

export async function removeGhlTags(contactId: string, tags: string[]) {
  await call("Removing tags", "DELETE", `/contacts/${contactId}/tags`, { tags })
}

/** Creates or updates the contact with this email. Adds only the tags given. Never throws. */
export async function upsertGhlContact(input: GhlContactInput): Promise<GhlUpsertResult> {
  try {
    const locationId = requireConfig()
    const { firstName, lastName } = splitName(input.name)
    const json = await call("Contact upsert", "POST", "/contacts/upsert", {
      locationId,
      email: input.email,
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
      ...(input.phone ? { phone: input.phone } : {}),
      source: input.source || "Instroom Website",
    })
    const contactId: string | undefined = json?.contact?.id || json?.id
    if (!contactId) throw new GhlError("GHL upsert succeeded but returned no contact id")

    const tags = Array.from(new Set([...(input.role ? [`Running: ${input.role}`] : []), ...(input.tags || [])]))
    if (tags.length) await addGhlTags(contactId, tags)
    return { success: true, contactId }
  } catch (err) {
    const error = ghlErrorMessage(err)
    console.error(`${LOG} upsert FAILED for ${input.email}: ${error}`)
    return { success: false, error }
  }
}

/** The contact with this email, created if there is none. An existing one only gets a missing name. */
export async function findOrCreateGhlContact(input: GhlContactInput): Promise<string> {
  const locationId = requireConfig()
  const found = await call(
    "Contact search", "GET",
    `/contacts/search/duplicate?locationId=${encodeURIComponent(locationId)}&email=${encodeURIComponent(input.email)}`
  )
  const contact = found?.contact
  if (contact?.id) {
    const { firstName, lastName } = splitName(input.name)
    if (firstName && !contact.firstName && !contact.lastName && !contact.name) {
      await call("Naming the contact", "PUT", `/contacts/${contact.id}`, { firstName, ...(lastName ? { lastName } : {}) })
    }
    return contact.id
  }
  const created = await upsertGhlContact(input)
  if (!created.contactId) throw new GhlError(created.error ?? "Couldn't create the GHL contact")
  return created.contactId
}

// ─── "Instroom Sales" pipeline ───────────────────────────────────────────────

export const GHL_SALES_PIPELINE = "zdu0HhUANlZp6AfoUalo"
export const GHL_STAGE_SIGNED_UP = "a36c9d4f-36e7-4741-90e5-893a4ab72581"
export const GHL_STAGE_PAID = "a02d9363-53a2-4854-ad15-d2a9ee8d1d86"
export const GHL_STAGE_SETUP_DONE = "b2011837-e1ac-41d7-9537-b1186a5d664c"
export const GHL_FIELD_LEAD_SOURCE = "LS232prQO91ItrSDAlp8"

// A sign-up moves a card only out of these. Any other stage, renamed ones
// included, keeps its card, so nobody is ever moved back.
const STAGES_BEFORE_SIGN_UP = ["new lead", "contacted", "replied", "demo booked", "not now"]

export type SalesStage = "signed_up" | "paid"
const STAGE_ID: Record<SalesStage, string> = { signed_up: GHL_STAGE_SIGNED_UP, paid: GHL_STAGE_PAID }

const leadSourceField = (value: string) => [{ id: GHL_FIELD_LEAD_SOURCE, field_value: value }]

/** True only when GHL returned the card's fields and "Lead source" has no value. */
function leadSourceIsEmpty(card: Json): boolean {
  if (!Array.isArray(card?.customFields)) return false
  const field = card.customFields.find((f: Json) => f?.id === GHL_FIELD_LEAD_SOURCE)
  if (!field) return true
  // The value's key differs by API version (fieldValue, fieldValueString, ...).
  return Object.entries(field)
    .filter(([key]) => !["id", "key", "type"].includes(key))
    .every(([, v]) => v == null || v === "" || (Array.isArray(v) && v.length === 0))
}

/** This contact's card in the sales pipeline, whatever its status. */
async function findSalesCardId(contactId: string): Promise<string | null> {
  const query = new URLSearchParams({
    location_id: requireConfig(),
    pipeline_id: GHL_SALES_PIPELINE,
    contact_id: contactId,
    status: "all",
    limit: "100",
  })
  const json = await call("Card search", "GET", `/opportunities/search?${query}`)
  if (!Array.isArray(json?.opportunities)) throw new GhlError("Card search returned no list")
  // Checked again here, so an ignored filter can never move someone else's card.
  const cards = (json.opportunities as Json[]).filter(
    (o) => o?.pipelineId === GHL_SALES_PIPELINE && (o.contactId ?? o.contact?.id) === contactId
  )
  const card =
    cards.find((o) => o.pipelineStageId === GHL_STAGE_SETUP_DONE) ??
    cards.find((o) => o.pipelineStageId === GHL_STAGE_PAID) ??
    cards.find((o) => o.status === "open") ??
    cards[0]
  return card?.id ?? null
}

async function stageName(stageId: string): Promise<string | null> {
  const json = await call(
    "Reading the pipeline", "GET",
    `/opportunities/pipelines?locationId=${encodeURIComponent(requireConfig())}`
  )
  const pipeline = json?.pipelines?.find((p: Json) => p?.id === GHL_SALES_PIPELINE)
  if (!Array.isArray(pipeline?.stages)) throw new GhlError("GHL didn't return the sales pipeline's stages")
  return pipeline.stages.find((s: Json) => s?.id === stageId)?.name?.trim().toLowerCase() ?? null
}

async function shouldMove(from: string, to: SalesStage): Promise<boolean> {
  if (from === STAGE_ID[to] || from === GHL_STAGE_PAID || from === GHL_STAGE_SETUP_DONE) return false
  return to === "paid" || STAGES_BEFORE_SIGN_UP.includes((await stageName(from)) ?? "")
}

async function moveCard(cardId: string, to: SalesStage, leadSource: string) {
  const json = await call("Reading the card", "GET", `/opportunities/${cardId}`)
  const card = json?.opportunity ?? json
  if (!card?.pipelineStageId) throw new GhlError("GHL returned the card without its stage")

  const update: Record<string, unknown> = {}
  if (await shouldMove(card.pipelineStageId, to)) {
    update.pipelineId = GHL_SALES_PIPELINE
    update.pipelineStageId = STAGE_ID[to]
    // A lost card stays hidden from the board unless it is reopened.
    if (card.status === "lost" || card.status === "abandoned") update.status = "open"
  }
  if (leadSourceIsEmpty(card)) update.customFields = leadSourceField(leadSource)
  if (Object.keys(update).length) await call("Moving the card", "PUT", `/opportunities/${cardId}`, update)
}

/** Puts the contact's one sales card in a stage, never backwards. Safe to repeat. Returns the card id. */
export async function placeSalesCard(contactId: string, to: SalesStage, name: string, leadSource: string): Promise<string> {
  const existing = await findSalesCardId(contactId)
  if (existing) {
    await moveCard(existing, to, leadSource)
    return existing
  }
  const res = await ghlFetch("POST", "/opportunities/", {
    locationId: requireConfig(),
    pipelineId: GHL_SALES_PIPELINE,
    pipelineStageId: STAGE_ID[to],
    contactId,
    name: name.slice(0, 255),
    status: "open",
    customFields: leadSourceField(leadSource),
  })
  if (res.ok) {
    const id = res.json?.opportunity?.id ?? res.json?.id
    if (!id) throw new GhlError("GHL created the card but returned no id")
    return id
  }
  // Already has one the search didn't show yet: use that card.
  const duplicate = res.status === 400 ? res.json?.meta?.existingId : null
  if (!duplicate) throw new GhlError(describe("Creating the card", res))
  await moveCard(duplicate, to, leadSource)
  return duplicate
}
