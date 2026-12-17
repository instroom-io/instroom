import { SolutionsPage } from "@/components/solutions-page"
import type { PageId } from "@/components/solutions-page/types"

const TYPES: PageId[] = ["freelancer", "agency", "dtc"]

export default async function Page({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams
  const initialPage: PageId = TYPES.includes(type as PageId) ? (type as PageId) : "hub"
  // key: remount when ?type= changes
  return <SolutionsPage key={initialPage} initialPage={initialPage} />
}
