// Shared by the Post Tracker and the Content page.

import { COLLAB_TYPE_IDS, COLLAB_TYPE_INFO, collabLabel, type Collab } from "@/lib/collab-types"

// Seeding / Gifting / UGC (INS-038), set on the Pipeline's Deal Agreed pop-up
// and only displayed here. The closed route maps old values to these.
const COLORS: Record<string, string> = {
  seeding: "bg-purple-100 text-purple-700",
  gifting: "bg-blue-100 text-blue-700",
  ugc:     "bg-orange-100 text-orange-700",
}

export const CAMPAIGN_TYPES = COLLAB_TYPE_IDS.map((id) => ({
  value: id,
  label: COLLAB_TYPE_INFO[id].title,
  color: COLORS[id],
  implied: COLLAB_TYPE_INFO[id].description,
}))

/** The type with its add-ons, e.g. "Gifting · Paid". */
export function CampaignBadge({ type, collab }: { type: string | null; collab?: Collab | null }) {
  const found = CAMPAIGN_TYPES.find(t => t.value === type)
  if (!found) return <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">Gifting</span>
  return (
    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${found.color}`} title={found.implied}>
      {collab ? collabLabel(collab) : found.label}
    </span>
  )
}
