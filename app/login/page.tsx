import type { Metadata } from "next"
import { LoginForm } from "@/components/login-form"
import { Logo } from "@/components/brand/logo"
import { Suspense } from "react"
import { redirect } from "next/navigation"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { ADMIN_EMAIL } from "@/lib/admin-auth"

export const metadata: Metadata = {
  title: "Log In | Instroom",
  description:
    "Log in to your Instroom workspace.",
  alternates: { canonical: "/login" },
  robots: { index: false, follow: true },
}

// Links that carry a message or another step: always show the form.
const SHOW_FORM_PARAMS = [
  "reason",
  "error",
  "authError",
  "linkGoogle",
  "showForgotPassword",
  "gmailError",
  "outlookError",
]

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams

  // Already signed in: go where signing in would.
  if (!SHOW_FORM_PARAMS.some((key) => key in params)) {
    const session = await getServerSession(authOptions)
    if (session?.user?.email) {
      if (session.user.email === ADMIN_EMAIL) redirect("/admin")
      const requested = [params.callbackUrl].flat()[0]
      // The route checks callbackUrl with safeRedirectPath.
      redirect(`/api/auth/redirect${requested ? `?callbackUrl=${encodeURIComponent(requested)}` : ""}`)
    }
  }

  return (
    <div className="min-h-svh w-full bg-[#F7F9F8] text-[#1E1E1E] relative overflow-hidden">
      <div className="fixed top-4 sm:top-6 left-4 sm:left-12 z-50">
        <Logo size="page" alt="Instroom" priority className="drop-shadow-sm" />
      </div>

      <div className="absolute top-0 left-0 w-64 sm:w-96 h-64 sm:h-96 rounded-full bg-[#1FAE5B]/8 blur-3xl -translate-x-1/2 -translate-y-1/2" />
      <div className="absolute bottom-0 right-0 w-56 sm:w-80 h-56 sm:h-80 rounded-full bg-[#0F6B3E]/6 blur-3xl translate-x-1/3 translate-y-1/3" />
      <div className="hidden sm:block absolute top-1/3 right-1/4 w-64 h-64 rounded-full bg-[#2C8EC4]/5 blur-3xl" />

      <div className="min-h-svh flex flex-col items-center justify-center px-4 sm:px-6 py-8 sm:py-0 gap-4 sm:gap-0 relative z-20">
        <Suspense>
          <LoginForm className="bg-[#1E1E1E] text-white rounded-2xl shadow-xl p-6 sm:p-8" />
        </Suspense>
      </div>
    </div>
  )
}
