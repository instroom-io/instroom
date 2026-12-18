// Discovery searches creator records in Instroom's database.
import DiscoveryPage from "./DiscoveryPage"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import MetaTest from "./MetaTest"

export default async function Page({ searchParams }: { searchParams: Promise<{ brandId?: string | string[] }> }) {
  const { brandId } = await searchParams
  const id = typeof brandId === "string" ? brandId.trim() : ""
  if (process.env.NODE_ENV === "development" && process.env.META_DISCOVERY_TEST_TOKEN &&
      process.env.META_TEST_EMAIL && (await getServerSession(authOptions))?.user.email === process.env.META_TEST_EMAIL)
    return <MetaTest><DiscoveryPage key={id} brandId={id} /></MetaTest>
  return <DiscoveryPage key={id} brandId={id} />
}
