// Run: node lib/niches.check.mjs
import assert from "node:assert/strict"
import { NICHES, nichePhrases, normalizeNiche, resolveNiche } from "./niches.mjs"
import { reviewRows, toCsv } from "../scripts/niche-inventory.mjs"

// One label can only mean one niche, and the full-text phrase allows letters, digits and spaces only.
const labels = NICHES.flatMap(niche => [niche.name, ...niche.aliases.map(([label]) => label)])
assert.equal(new Set(labels.map(normalizeNiche)).size, labels.length, "a label is listed twice")
assert.equal(new Set(NICHES.map(niche => niche.id)).size, NICHES.length, "an id is used twice")
for (const label of labels) assert.match(label, /^[\p{L}\p{N} ]{2,100}$/u, label)

// The approved labels are one niche, however they are typed.
for (const label of ["Cooking", "Cooking Enthusiast", "Cooking Enthusiasts", "COOKING", "cooking enthusiasts", "  Cooking   Enthusiast ",
  "Cooking\u00a0Enthusiast", "Cooking\tEnthusiasts", "Ｃｏｏｋｉｎｇ", "Homecooks", "home cook", "Home  Cooks"]) assert.equal(resolveNiche(label)?.id, "cooking", label)
assert.deepEqual(nichePhrases(resolveNiche("cooking enthusiasts")), ["Cooking", "Homecooks", "Home Cook"])
// An alias without the niche's name needs its own phrase.
assert.deepEqual(nichePhrases({ id: "x", name: "Cooking", aliases: [["Cooking Fan", "en"], ["Koken", "nl"]] }), ["Cooking", "Koken"])

// Narrower, related, professional and unapproved labels stay ordinary keywords.
for (const label of ["Home Cooking", "Healthy Cooking", "Vegan Cooking", "Family Cooking", "Budget Cooking", "Baking", "Meal Preparation", "Nutrition",
  "Culinary Arts", "Professional Chef", "Personal Chef", "Chef Instructor", "Restaurant Reviews", "Food Reviews", "Mukbang", "Food Travel",
  "Cooking Lover", "Koken", "Cocina", "Gamer", "Cook", "", null, undefined]) assert.equal(resolveNiche(label), null, String(label))

// The review file: only the authorised labels are approved, no creator is lost, and nothing runs as a formula.
const rows = reviewRows([{ niche: "Cooking", creators: 5 }, { niche: "cooking enthusiasts", creators: 4 }, { niche: "Gamers", creators: 3 }, { niche: "Healthy Cooking", creators: 2 },
  { niche: "Dog Owner", creators: 1 }, { niche: "Dog Owners", creators: 9 }, { niche: "dog owners", creators: 2 }, { niche: "Self-Care", creators: 6 }, { niche: "Self Care", creators: 1 },
  { niche: "Food • Moms", creators: 1 }, { niche: "someusername", creators: 1 }, { niche: null, creators: 7 }])
const row = label => rows.find(([original]) => original === label)
assert.equal(rows.reduce((sum, r) => sum + r[2], 0), 42)
assert.deepEqual(rows.filter(r => r[7] === "approved").map(r => r[0]), ["Cooking", "cooking enthusiasts"])
assert.deepEqual(row("Gamers").slice(3, 8), ["Gaming", "possible equivalent", "English", "medium", "needs review"])
assert.deepEqual([row("Healthy Cooking")[3], row("Healthy Cooking")[7]], ["", "not equivalent"])
assert.deepEqual(["Dog Owners", "dog owners", "Dog Owner", "Self Care"].map(label => [row(label)[3], row(label)[4]]), [["Dog Owners", "most used spelling"],
  ["Dog Owners", "case or space variation"], ["Dog Owners", "singular or plural variation"], ["Self-Care", "spacing or punctuation variation"]])
assert.equal(row("Koken")[2], 0)
assert.ok(!toCsv(rows).includes("someusername"))
assert.ok(toCsv([["=1+1", 'a,"b"']]).endsWith(`'=1+1,"a,""b"""\r\n`))

console.log("niches ok")
