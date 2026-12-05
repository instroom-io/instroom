// Shared by the Post Tracker and the Content page.

// Canonical Collaboration Type list — same ids/labels as the Pipeline board's
// collab type modal (kanban-board.tsx COLLAB_TYPES), since this value is set
// there and only ever displayed (read-only) here.
export const CAMPAIGN_TYPES = [
  { value: "gifting",           label: "Gifting – No Obligation", color: "bg-purple-100 text-purple-700",  implied: "Product sent, no payment, no commission" },
  { value: "gifting-content",   label: "Gifting with Content",    color: "bg-violet-100 text-violet-700",  implied: "Product sent, no payment, no commission, content expected" },
  { value: "paid",              label: "Paid",                color: "bg-blue-100 text-blue-700",      implied: "Product sent + flat fee" },
  { value: "affiliate",         label: "Affiliate – Commission Link", color: "bg-green-100 text-green-700",    implied: "Product sent + commission link" },
  { value: "affiliate-discount", label: "Affiliate – Discount Code", color: "bg-emerald-100 text-emerald-700", implied: "Product sent + discount code" },
  { value: "ugc",               label: "UGC",                 color: "bg-orange-100 text-orange-700",  implied: "Product sent, brand owns content, no post required" },
  { value: "tiktok-shop",       label: "TikTok Shop",         color: "bg-pink-100 text-pink-700",      implied: "Product sent + in-app shop tagging + commission" },
  { value: "paid-affiliate",    label: "Paid + Affiliate",    color: "bg-indigo-100 text-indigo-700",  implied: "Product sent + flat fee + commission" },
  { value: "ugc-paid",          label: "UGC + Paid",          color: "bg-amber-100 text-amber-700",    implied: "Product sent + flat fee + brand owns content" },
  { value: "tiktok-shop-paid",  label: "TikTok Shop + Paid",  color: "bg-rose-100 text-rose-700",      implied: "TikTok Shop + flat fee on top" },
  { value: "ambassador",        label: "Ambassador",          color: "bg-cyan-100 text-cyan-700",      implied: "Product sent + multiple content" },
]

export function CampaignBadge({ type }: { type: string | null }) {
  const found = CAMPAIGN_TYPES.find(t => t.value === type)
  if (!found) return <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">Gifting</span>
  return <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${found.color}`}>{found.label}</span>
}
