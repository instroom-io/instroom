// Lists every saved niche label with its number of creators, and suggests which labels could mean the same, for a person to review.
// Reads the database once (counts per label, no creators) and writes DISCOVERY_NICHE_MAPPING_REVIEW.csv. It approves nothing:
// approved mappings are in lib/niches.mjs. Overwrites the file, so keep reviewed notes elsewhere.
// Run: node --env-file=.env --env-file-if-exists=.env.local scripts/niche-inventory.mjs
import { writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { normalizeNiche, resolveNiche } from "../lib/niches.mjs"

// Suggestions to review: [labels, niche, language, confidence, note]. A label nobody has yet is listed with 0 creators.
const CANDIDATES = [
  [["Cooking Lover", "Cooking Lovers"], "Cooking", "English", "medium"],
  [["Fitness Enthusiast", "Fitness Enthusiasts", "Fitness Lover"], "Fitness", "English", "medium"],
  [["Gamer", "Gamers", "Gaming Enthusiast"], "Gaming", "English", "medium"],
  [["Traveler", "Traveller", "Travel Enthusiast"], "Travel", "English", "medium"],
  [["Traveling"], "Travel", "English", "medium", "Found in the database, not in the brief."],
  [["Beauty Enthusiast", "Beauty Enthusiasts", "Beauty Lover"], "Beauty", "English", "medium"],
  [["Gardening Enthusiast", "Gardening Enthusiasts"], "Gardening", "English", "medium"],
  [["Fashion Enthusiast", "Fashion Enthusiasts", "Fashion Lover"], "Fashion", "English", "medium"],
  [["Koken", "Kookliefhebber"], "Cooking", "Dutch", "medium"],
  [["Kochen"], "Cooking", "German", "medium"],
  [["Cuisine"], "Cooking", "French", "low", "Also an English word, and French for kitchen."],
  [["Passionné de cuisine"], "Cooking", "French", "medium"],
  [["Cocina"], "Cooking", "Spanish", "low", "Also means kitchen."],
  [["Cucina"], "Cooking", "Italian", "low", "Also means kitchen."],
]
const MISSPELLED = { lifetsyle: "Lifestyle", lifestye: "Lifestyle", "coffe lover": "Coffee Lover", "cat ower": "Cat Owner",
  "luxurious trave": "Luxurious travel", "large vihecle": "Large Vehicle", grommers: "Groomers" }
// Close to Cooking but a different audience, so never proposed as the same niche. First match wins.
const NOT_COOKING = [
  [/\bcooking\b/, "narrower niche", "Kind of cooking. A Cooking search already finds it, as the label contains the word."],
  [/^(home ?|farm |home & kitchen )cooks?$|who cooks$|^(hobby ?|home )chefs?$/, "narrower niche", "Home, hobby or family cooks. A Cooking search does not find this label."],
  [/chef|dieti[ct]ian|nutritionist|culinary/, "professional niche", "A profession, not the same as Cooking."],
  [/^(cook|foodie|food lovers?|kitchen vloggers)$/, "ambiguous", "Could be cooking, eating or a job. Needs a person to decide."],
  [/bak(ing|ers?)\b|sourdough|recipe|cookware|cooker|^food|nutrition|meal prep|mukbang|restaurant/, "related niche", "Near Cooking, but a different focus."],
]

const SEVERAL = ["", "several niches", "English (assumed)", "", "not proposed", "One label for several niches. Mapping it to one would lose the others."]

const singular = word => word.length > 3 ? word.replace(/ies$/, "y").replace(/([^s])s$/, "$1") : word
const words = label => normalizeNiche(label).replace(/&/g, " and ").split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const compact = label => words(label).join("")
const groupKey = label => words(label).map(singular).join("")
const candidates = new Map(CANDIDATES.flatMap(([labels, ...rest]) => labels.map(label => [normalizeNiche(label), rest])))

/** @param {{ niche: string | null, creators: number }[]} labels one row per exact spelling */
export function reviewRows(labels) {
  const saved = labels.filter(row => row.niche?.trim()).sort((a, b) => b.creators - a.creators || (a.niche < b.niche ? -1 : 1))
  const groups = new Map()
  for (const row of saved) groups.set(groupKey(row.niche), [...groups.get(groupKey(row.niche)) ?? [], row.niche])
  const known = new Map([...saved].reverse().map(row => [normalizeNiche(row.niche), row.niche])) // the most used spelling

  const review = label => {
    const text = normalizeNiche(label), near = NOT_COOKING.find(([pattern]) => pattern.test(text))
    const group = groups.get(groupKey(label)) ?? [], main = group[0]
    const niche = resolveNiche(label)
    if (niche) return [niche.name, text === normalizeNiche(niche.name) ? "canonical niche" : "equivalent", "English", "high", "approved", "Approved by the owner."]
    if (candidates.has(text)) {
      const [name, language, confidence, note = ""] = candidates.get(text)
      return [name, language === "English" ? "possible equivalent" : "possible translation", language, confidence, "needs review", note]
    }
    if (MISSPELLED[text]) return [MISSPELLED[text], "misspelled", "English", "high", "needs review", ""]
    if (group.length > 1) {
      const also = near ? " " + near[2] : ""
      if (group.every(other => normalizeNiche(other) === text)) return [main, label === main ? "most used spelling" : "case or space variation",
        "English (assumed)", "high", "no approval needed", "Searches already ignore capitals and outer spaces." + also]
      if (normalizeNiche(main) === text) return [main, label === main ? "most used spelling" : "case or space variation", "English (assumed)", "high",
        "no approval needed", (label === main ? "Other labels are proposed for this one." : "Searches already ignore capitals.") + also]
      return compact(main) === compact(label)
        ? [main, "spacing or punctuation variation", "English (assumed)", "high", "needs review", also.trim()]
        : [main, "singular or plural variation", "English (assumed)", "medium", "needs review", ("A plural can mean something else." + also)]
    }
    if (/[•,|]| \/ /.test(label)) return SEVERAL
    if (near) return ["", near[1], "English", "high", "not equivalent", near[2]]
    if (label.includes("/")) return SEVERAL
    const base = known.get(text.replace(/ (enthusiasts?|lovers?|fans?)$/, ""))
    if (base && base !== label) return [base, "possible equivalent", "English (assumed)", "low", "needs review", "Suggested by its last word only."]
    if (/&| and /.test(text)) return ["", "ambiguous", "English (assumed)", "", "not proposed", "May be one niche or two."]
    return ["", "none found", "English (assumed)", "", "not proposed", ""]
  }

  // Typed into the wrong field: hide what looks like a username, email or phone number.
  const personal = label => /@|https?:|\d{7,}/.test(label) || (/^[a-z0-9._]{9,}$/.test(label) && groups.get(groupKey(label)).length === 1 && !candidates.has(label))
  const absent = [...candidates.keys()].filter(text => !known.has(text))
    .map(text => CANDIDATES.flatMap(([labels]) => labels).find(label => normalizeNiche(label) === text))
  const none = labels.filter(row => !row.niche?.trim()).reduce((sum, row) => sum + row.creators, 0)
  return [
    ...saved.map(({ niche, creators }) => personal(niche)
      ? ["(hidden: looks like contact details or a username)", "", creators, "", "not a niche", "", "", "not proposed", ""]
      : [niche, normalizeNiche(niche), creators, ...review(niche)]),
    ...absent.map(label => { const row = review(label); return [label, normalizeNiche(label), 0, ...row.slice(0, 5), ("No creator has this label. " + row[5]).trim()] }),
    ["(no niche saved)", "", none, "", "no label", "", "", "not proposed", "Not found by niche searches."],
  ]
}

const HEADERS = ["Original niche label", "Normalized label", "Existing creator count", "Proposed canonical niche", "Relationship type",
  "Language", "Mapping confidence", "Approval status", "Review notes"]
// A leading quote stops spreadsheets from running a label as a formula.
const cell = value => { const text = String(value).replace(/^(?=\s*[=+\-@])/, "'"); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text }
export const toCsv = rows => "\uFEFF" + [HEADERS, ...rows].map(row => row.map(cell).join(",")).join("\r\n") + "\r\n"

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { PrismaClient } = await import("@prisma/client")
  const db = new PrismaClient({ log: [] })
  try {
    // Binary, so spellings that differ only in capitals or spaces stay apart.
    const labels = await db.$queryRaw`SELECT MIN(niche) AS niche, COUNT(*) AS creators FROM Influencer WHERE is_draft = false GROUP BY CAST(niche AS BINARY)`
    const rows = reviewRows(labels.map(row => ({ niche: row.niche, creators: Number(row.creators) })))
    writeFileSync(new URL("../DISCOVERY_NICHE_MAPPING_REVIEW.csv", import.meta.url), toCsv(rows))
    console.log(`${rows.length} rows written, ${rows.filter(row => row[7] === "needs review").length} need review`)
  } catch (error) {
    // Database errors can hold the server's address.
    console.error("The niche inventory failed:", error.code || error.name)
    process.exitCode = 1
  } finally {
    await db.$disconnect()
  }
}
