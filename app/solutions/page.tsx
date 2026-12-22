import type { Metadata } from "next"
import { SolutionsPage } from "@/components/solutions-page"
import type { PageId } from "@/components/solutions-page/types"

const TYPES: PageId[] = ["freelancer", "agency", "dtc"]

const META: Record<PageId, { title: string; description: string }> = {
  hub: {
    title: "Solutions for Freelancers, Agencies and Brands | Instroom",
    description: "How Instroom fits freelance influencer managers, agencies running many clients, and DTC brands running creator programs in-house.",
  },
  freelancer: {
    title: "Influencer Management Software for Freelancers | Instroom",
    description: "Run every client's creators, emails, deals and reports from one Instroom workspace, without spreadsheets or lost threads.",
  },
  agency: {
    title: "Influencer Marketing Software for Agencies | Instroom",
    description: "One workspace per client, shared pipelines and client-ready reports. Instroom helps agencies run creator campaigns at scale.",
  },
  dtc: {
    title: "Influencer Marketing Software for DTC Brands | Instroom",
    description: "Manage creators, Shopify gifting, posts and results in one place. Instroom helps DTC founders run influencer marketing in-house.",
  },
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ type?: string }> }): Promise<Metadata> {
  const { type } = await searchParams
  const page: PageId = TYPES.includes(type as PageId) ? (type as PageId) : "hub"
  return { ...META[page], alternates: { canonical: page === "hub" ? "/solutions" : `/solutions?type=${page}` } }
}

export default async function Page({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams
  const initialPage: PageId = TYPES.includes(type as PageId) ? (type as PageId) : "hub"
  // key: remount when ?type= changes
  return <SolutionsPage key={initialPage} initialPage={initialPage} />
}
