// Niche labels that mean the same thing. Searches and suggestions turn an approved alias into its niche's name, so every creator
// is covered, saved or future, and their own label (Influencer.niche) is never changed.
// Approved mappings only: candidates are in DISCOVERY_NICHE_MAPPING_REVIEW.csv. Related or narrower niches (Home Cooking, Baking,
// Food Reviews) are different audiences and don't belong here. Letters, digits and spaces only, for the full-text search.
/** @type {{ id: string, name: string, aliases: [label: string, language: string][] }[]} */
export const NICHES = [
  { id: "cooking", name: "Cooking", aliases: [["Cooking Enthusiast", "en"], ["Cooking Enthusiasts", "en"],
    ["Homecooks", "en"], ["Home Cook", "en"], ["Home Cooks", "en"]] },
]

export const normalizeNiche = label => String(label ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()

const byLabel = new Map(NICHES.flatMap(niche => [niche.name, ...niche.aliases.map(([label]) => label)].map(label => [normalizeNiche(label), niche])))

/** The approved niche for exactly this label, or null: anything else stays an ordinary keyword. */
export const resolveNiche = label => byLabel.get(normalizeNiche(label)) ?? null

/** The phrases that find a niche's creators. A label containing another one ("Cooking Enthusiast") is already found by it. */
export function nichePhrases(niche) {
  const labels = [niche.name, ...niche.aliases.map(([label]) => label)]
  return labels.filter(label => !labels.some(other => other !== label && normalizeNiche(label).includes(normalizeNiche(other))))
}
