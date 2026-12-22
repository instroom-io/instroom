import type { Metadata } from "next"
import { Logo } from "@/components/brand/logo"
import { resolveUploadCode } from "@/lib/ugc-upload"
import { CreatorUpload } from "./creator-upload"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Upload your content | Instroom",
  robots: { index: false, follow: false },
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#F7F9F8] px-4 py-10">
      <div className="mx-auto max-w-lg">
        <div className="mb-6 flex justify-center"><Logo /></div>
        {children}
      </div>
    </div>
  )
}

// A UGC creator's private upload page (INS-049). No sign-in: the signed code
// in the address is the permission. Files go to the brand's Google Drive.
export default async function UploadPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const ctx = await resolveUploadCode(code)

  if (!ctx || !ctx.isUgc) {
    return (
      <Shell>
        <div className="rounded-2xl bg-white p-8 text-center shadow-sm">
          <p className="text-lg font-semibold text-gray-800">This upload link doesn&apos;t work</p>
          <p className="mt-1 text-sm text-gray-500">It may have been replaced by a new one. Ask the brand for the current link.</p>
        </div>
      </Shell>
    )
  }

  return (
    <Shell>
      <div className="rounded-2xl bg-white p-6 sm:p-8 shadow-sm">
        <h1 className="text-xl font-bold text-gray-900">Upload your content for {ctx.brandName}</h1>
        <p className="mt-1 text-sm text-gray-500">
          Hi @{ctx.handle}! Upload the videos and photos you made for {ctx.brandName}. They go straight to the brand&apos;s Google Drive.
        </p>
        <div className="mt-6">
          <CreatorUpload code={code} alreadyReceived={ctx.received.filter((r) => r.kind === "file").length} />
        </div>
      </div>
      <p className="mt-4 text-center text-[11px] text-gray-400">Only people with this link can upload here. Powered by Instroom.</p>
    </Shell>
  )
}
