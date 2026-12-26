// Creator account health (lib/creator-health.mjs). Without a flag it only reads: counts, and what a full audit would take.
// Run: node --env-file=.env --env-file=.env.local scripts/creator-health.mjs
//   --run [--posts=100] [--stats=0] [--minutes=10]   check creators never checked before. posts = free Meta calls;
//                                                    stats = paid Instroom lookups. Ctrl+C is safe: run it again to go on, after
//                                                    about 2 minutes.
//   --confirm-deleted=<creator id> | --confirm-suspended=<creator id>   hide one from Discovery (lists and campaigns stay)
//   --restore=<creator id>                                              have it checked again
import { parseArgs } from "node:util"
import { PrismaClient } from "@prisma/client"
import { ACTIVITY, decide, healthOn } from "../lib/creator-health.mjs"
import { STATS_FRESH_MS } from "../lib/discovery-config.mjs"
import { refreshStale } from "../lib/discovery-refresh-job.mjs"

const text = { type: "string" }
const { values: o } = parseArgs({ options: { run: { type: "boolean" }, posts: text, stats: text, minutes: text,
  "confirm-deleted": text, "confirm-suspended": text, restore: text } })
const count = (name, fallback, max) => {
  const n = Number(o[name] ?? fallback)
  if (!Number.isSafeInteger(n) || n < 0 || n > max) throw new Error(`--${name} must be 0 to ${max}`)
  return n
}
const posts = count("posts", 100, 5000), stats = count("stats", 0, 5000), minutes = count("minutes", 10, 240)
const decisions = [["confirm-deleted", "DELETED"], ["confirm-suspended", "SUSPENDED"], ["restore", "RESTORE"]].filter(([flag]) => o[flag] !== undefined)
if (decisions.length + (o.run ? 1 : 0) > 1) throw new Error("Use one of --run, --confirm-deleted, --confirm-suspended, --restore at a time.")
if ((o.run || decisions.length) && !healthOn()) throw new Error("Set DISCOVERY_HEALTH=1 first (after its migration).")

const db = new PrismaClient()
try {
  if (decisions.length) {
    const [[flag, decision]] = decisions
    console.log(await decide(db, o[flag], decision) ? { id: o[flag], decision } : "No creator has that id.")
  } else if (o.run) {
    console.log(await refreshStale(db, { posts, stats, ms: minutes * 60000, audit: true }) ?? "Another run is going.")
  } else await report()
} finally {
  await db.$disconnect()
}

async function report() {
  const on = healthOn()
  const day = n => `UTC_TIMESTAMP(3) - INTERVAL ${n} DAY`
  let from = 0
  // By saved post dates. An old date only proves inactivity when Meta confirmed it recently, which posts_verified_at tells.
  const activity = ACTIVITY.map(([name, max, every]) => {
    const sql = [from && `i.last_post_at < ${day(from)}`, max < Infinity && `i.last_post_at >= ${day(max)}`,
      max > 30 && on && `h.posts_verified_at >= ${day(2 * every)}`].filter(Boolean).join(" AND ")
    from = max
    return [name, sql]
  })
  const sums = Object.entries({
    instagram: "i.platform = 'Instagram'", tiktok: "i.platform = 'TikTok'",
    no_post_date: "i.last_post_at IS NULL", ...Object.fromEntries(activity),
    stats_due: `i.platform IN ('Instagram', 'TikTok') AND (i.stats_checked_at IS NULL OR i.stats_checked_at < ${day(STATS_FRESH_MS / 86400000)})`,
    ...(on ? { audited: "h.influencer_id IS NOT NULL", to_audit_instagram: "i.platform = 'Instagram' AND h.influencer_id IS NULL",
      to_audit_tiktok: "i.platform = 'TikTok' AND h.influencer_id IS NULL", not_on_meta: "h.status = 'UNKNOWN'",
      no_platform_id: "h.platform_creator_id IS NULL",
      ...Object.fromEntries(["ACTIVE", "PRIVATE", "PENDING_VERIFICATION", "UNAVAILABLE", "DELETED", "SUSPENDED"].map(s => ["status_" + s, `h.status = '${s}'`])) } : {}),
  })
  const [row] = await db.$queryRawUnsafe(`SELECT COUNT(*) AS total, ${sums.map(([name, sql]) => `SUM(CASE WHEN ${sql} THEN 1 ELSE 0 END) AS \`${name}\``).join(", ")}
    FROM \`Influencer\` i ${on ? "LEFT JOIN `InfluencerHealth` h ON h.influencer_id = i.id" : ""} WHERE i.is_draft = 0 AND i.is_suspended = 0`)
  const n = Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value ?? 0)]))
  console.log(n)
  if (!on) console.log("DISCOVERY_HEALTH is off: nothing about accounts is saved yet, and older groups only go by saved dates.")
  const instagram = on ? n.to_audit_instagram : n.instagram, tiktok = on ? n.to_audit_tiktok : n.tiktok
  console.log({
    batch: { posts, stats }, freeMetaCalls: instagram, runsForMeta: posts ? Math.ceil(instagram / posts) : null,
    daysForMetaAtOneRunEvery15Minutes: posts ? Math.ceil(instagram / posts / 96) : null,
    paidLookupsTikTok: tiktok, paidLookupsInstagram: on ? n.not_on_meta + " so far (accounts Meta has nothing for), 2 monthly calls each" : "unknown until Meta has been asked",
  })
  console.log("Provider capacity isn't known here: Meta's limit shows only in its answers, and the job stops by itself when it is close.")
}
