// Imports a creators CSV (Client, Instagram Handle, Niche, Gender, Location, Followers Count, Contact Info / Email)
// into Influencer. New handles are inserted; creators already in the database are left untouched.
// Dry run by default. Run: node --env-file=.env --env-file=.env.local scripts/import-creators-csv.mjs <file.csv> [--apply]
import { createReadStream } from "node:fs"
import { createInterface } from "node:readline"
import { PrismaClient } from "@prisma/client"

// Minimal RFC 4180 line parser: quoted fields may hold commas and "" escapes.
export function parseLine(line) {
  const out = []
  let cur = "", quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
      else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === ",") { out.push(cur); cur = "" }
    else cur += ch
  }
  out.push(cur)
  return out
}

const places = { usa: "United States", us: "United States", "united state": "United States", uk: "United Kingdom", gb: "United Kingdom" }

export function normalize(row) {
  const handle = String(row["Instagram Handle"] || "").trim().replace(/^@/, "").toLowerCase()
  if (!/^[a-z0-9._]{1,30}$/.test(handle)) return null
  const rawEmail = String(row["Contact Info / Email"] || "").trim()
  const count = Number(String(row["Followers Count"] || "").replace(/,/g, ""))
  const location = String(row.Location || "").trim()
  return {
    handle, platform: "Instagram",
    niche: String(row.Niche || "").trim().slice(0, 100) || null,
    gender: String(row.Gender || "").trim().slice(0, 20) || null,
    location: (places[location.toLowerCase()] || location).slice(0, 255) || null,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : null,
    follower_count: Number.isSafeInteger(count) && count >= 0 ? count : 0,
    social_link: `https://www.instagram.com/${handle}/`,
  }
}

async function main() {
  const [file, flag] = process.argv.slice(2)
  if (!file) throw new Error("Pass a CSV file")
  const lines = createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity })
  let header, rows = 0, invalid = 0
  const unique = new Map()
  for await (const line of lines) {
    if (!header) { header = parseLine(line.replace(/^\uFEFF/, "")); continue }
    if (!line.trim()) continue
    rows++
    const cells = parseLine(line)
    const r = normalize(Object.fromEntries(header.map((h, i) => [h, cells[i]])))
    if (!r) invalid++
    else if (!unique.has(r.handle)) unique.set(r.handle, r)
  }
  const db = new PrismaClient()
  try {
    const all = [...unique.values()]
    let existing = 0
    for (let i = 0; i < all.length; i += 5000) {
      existing += await db.influencer.count({ where: { platform: "Instagram", handle: { in: all.slice(i, i + 5000).map(r => r.handle) } } })
    }
    console.log({ rows, invalid, uniqueHandles: all.length, alreadyInDatabase: existing, new: all.length - existing })
    if (flag !== "--apply") return console.log("Dry run only. Add --apply to insert.")
    let inserted = 0
    for (let i = 0; i < all.length; i += 1000) {
      inserted += (await db.influencer.createMany({ data: all.slice(i, i + 1000), skipDuplicates: true })).count
      if ((i / 1000) % 25 === 0) console.log({ processed: Math.min(i + 1000, all.length), inserted })
    }
    console.log({ inserted, skippedExisting: all.length - inserted })
  } finally {
    await db.$disconnect()
  }
}

if (process.argv[1]?.endsWith("import-creators-csv.mjs")) main().catch(e => { console.error(e.message); process.exitCode = 1 })
