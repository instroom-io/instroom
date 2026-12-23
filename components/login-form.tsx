"use client"

import { useState, useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { safeRedirectPath } from "@/lib/safe-redirect"
import { signIn } from "next-auth/react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ForgotPasswordModal } from "@/components/forgot-password-modal"
import { IconEye, IconEyeOff } from "@tabler/icons-react"

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"div">) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showForgotPassword, setShowForgotPassword] = useState(
    searchParams?.get("showForgotPassword") === "true"
  )
  const [step, setStep] = useState<"credentials" | "2fa">("credentials")
  const [formData, setFormData] = useState({
    email: "",
    password: "",
  })
  const [twoFactorCode, setTwoFactorCode] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(false)

  // Google on a password account: confirm the password once, then link.
  const linkTicket = searchParams?.get("linkGoogle") ?? null
  const [linkInfo, setLinkInfo] = useState<{ email: string; twoFactor: boolean } | null>(null)
  const [linkPassword, setLinkPassword] = useState("")
  const [linkCode, setLinkCode] = useState("")

  useEffect(() => {
    if (!linkTicket) return
    fetch("/api/auth/link-google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket: linkTicket }),
    })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}))
        if (r.ok && d.email) setLinkInfo({ email: d.email, twoFactor: !!d.twoFactor })
        else setError(d.error || "This link has expired. Please click Sign in with Google again.")
      })
      .catch(() => setError("Something went wrong. Please try again."))
  }, [linkTicket])

  const handleLinkGoogle = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)
    try {
      const r = await fetch("/api/auth/link-google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket: linkTicket, password: linkPassword, twoFactorCode: linkCode }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.linked) {
        if (d.twoFactor && linkInfo) setLinkInfo({ ...linkInfo, twoFactor: true })
        setError(d.error || "Couldn't connect Google. Please try again.")
        setIsLoading(false)
        return
      }
      await signIn("google", { callbackUrl: "/api/auth/redirect", redirect: true })
    } catch {
      setError("Something went wrong. Please try again.")
      setIsLoading(false)
    }
  }

  // Read by lib/auth.ts at sign-in.
  const saveRemember = () => {
    const secure = location.protocol === "https:" ? "; secure" : ""
    document.cookie = remember
      ? `instroom_remember=1; path=/; max-age=${30 * 24 * 60 * 60}; samesite=lax${secure}`
      : `instroom_remember=0; path=/; samesite=lax${secure}`
  }

  useEffect(() => {
    const errorParam = searchParams?.get("error")
    const messageParam = searchParams?.get("message")
    const authErrorParam = searchParams?.get("authError")

    const reasonParam = searchParams?.get("reason")

    if (reasonParam === "expired") {
      setError("Your session has expired. Please sign in again.")
    } else if (authErrorParam === "use-email-password") {
      setError("This account was created with email and password. Please sign in using your email and password.")
    } else if (authErrorParam === "google-linked-elsewhere") {
      setError("This Google account is already connected to another Instroom login. Sign in with your email and password.")
    } else if (authErrorParam === "account-exists-with-password") {
      setError("This email is already registered with email and password. Please sign in using your email and password.")
    } else if (errorParam === "account-exists" && messageParam) {
      setError(decodeURIComponent(messageParam))
    }
  }, [searchParams])

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { id, value } = e.target
    setFormData((prev) => ({ ...prev, [id]: value }))
    setError(null)
  }

  const afterSignIn = async () => {
    if (formData.email.trim().toLowerCase() === "admin@instroom.io") {
      router.push("/admin")
      return
    }

    // Return the user to whatever protected page bounced them here. Validated,
    // because this value came out of the query string.
    const intended = searchParams?.get("callbackUrl")
    if (intended) {
      const target = safeRedirectPath(intended, "")
      if (target) {
        router.push(target)
        return
      }
    }

    try {
      const onboardingResponse = await fetch("/api/check-onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: formData.email }),
      })

      // On failure, dashboard rather than onboarding.
      if (onboardingResponse.ok) {
        const { isComplete } = await onboardingResponse.json()
        router.push(isComplete ? "/dashboard" : "/onboarding")
      } else {
        router.push("/dashboard")
      }
    } catch {
      router.push("/dashboard")
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!formData.email.trim() || !formData.password.trim()) {
      setError("Email and password are required")
      return
    }

    setIsLoading(true)

    try {
      const rateLimitResponse = await fetch("/api/auth/check-rate-limit", {
        method: "POST",
      })
      const rateLimitData = await rateLimitResponse.json()

      if (!rateLimitResponse.ok || rateLimitData.blocked) {
        setError(rateLimitData.error || "Too many login attempts. Please try again later.")
        setIsLoading(false)
        return
      }

      // Check if this account needs a 2FA code before attempting real sign-in
      const checkResponse = await fetch("/api/auth/2fa-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: formData.email, password: formData.password }),
      })
      // Tolerates a non-JSON body. A server error page is HTML, so parsing it
      // threw and sent the whole submit into the generic catch below — the
      // reason an unreachable database read as "An error occurred. Please try
      // again." instead of the server's actual, retryable message.
      const checkData = await checkResponse.json().catch(() => ({} as { error?: string }))

      if (!checkResponse.ok) {
        setError(
          checkData.error ||
            (checkResponse.status >= 500
              ? "Can't reach the server right now. Please try again in a moment."
              : "Invalid email or password")
        )
        setIsLoading(false)
        return
      }

      if (checkData.requiresTwoFactor) {
        setStep("2fa")
        setIsLoading(false)
        return
      }

      saveRemember()
      const result = await signIn("credentials", {
        email: formData.email,
        password: formData.password,
        redirect: false,
      })

      if (result?.error) {
        if (result.error === "GoogleSignupOnly") {
          setError("This account was created with Google. Please sign in using your Google account.")
          return
        }
        setError("Invalid email or password")
        return
      }

      await afterSignIn()
    } catch (err) {
      setError("An error occurred. Please try again.")
    } finally {
      setIsLoading(false)
    }
  }

  const handleTwoFactorSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!twoFactorCode.trim()) {
      setError("Please enter your authentication code")
      return
    }

    setIsLoading(true)
    try {
      saveRemember()
      const result = await signIn("credentials", {
        email: formData.email,
        password: formData.password,
        twoFactorCode,
        redirect: false,
      })

      if (result?.error) {
        if (result.error === "InvalidTwoFactorCode") {
          setError("Invalid code. Please try again.")
        } else {
          setError("Something went wrong. Please try again.")
        }
        return
      }

      await afterSignIn()
    } catch (err) {
      setError("An error occurred. Please try again.")
    } finally {
      setIsLoading(false)
    }
  }

  const handleGoogleLogin = async () => {
    // Guard against a second click while the first is still navigating —
    // two concurrent OAuth round trips race to set the session cookie.
    if (isLoading) return
    try {
      setIsLoading(true)
      setError(null)

      // The intended destination has to survive the trip to Google and back,
      // so it rides on the callbackUrl that /api/auth/redirect receives.
      const intended = safeRedirectPath(searchParams?.get("callbackUrl"), "")
      const target = intended
        ? `/api/auth/redirect?callbackUrl=${encodeURIComponent(intended)}`
        : "/api/auth/redirect"

      saveRemember()
      await signIn("google", { callbackUrl: target, redirect: true })
      // No setIsLoading(false) on success: the browser is navigating away, and
      // re-enabling the button would let it be clicked mid-redirect.
    } catch (err) {
      setError("Google login failed. Please try again.")
      setIsLoading(false)
    }
  }

  if (linkTicket) {
    return (
      <div className="flex flex-col gap-4 sm:gap-6 w-full max-w-sm sm:max-w-lg">
        <Card className={cn(className, "rounded-2xl shadow-lg p-6 sm:p-8 border border-[#0F6B3E]/15 bg-gradient-to-b from-white via-white to-[#0F6B3E]/5 relative overflow-hidden")} {...props}>
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-transparent via-[#1FAE5B] to-transparent" />
          <CardHeader className="gap-2 pb-2 pt-4">
            <CardTitle className="text-xl sm:text-2xl font-bold text-gray-900">Connect Google to your account</CardTitle>
            <CardDescription className="text-xs sm:text-sm text-gray-600">
              {linkInfo
                ? `${linkInfo.email} already has an Instroom account with a password. Enter it once to connect Google. After that, you can sign in either way.`
                : "Checking your account…"}
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-6">
            {error && (
              <div className="mb-6 rounded-lg border border-[#F4B740]/40 bg-[#F4B740]/8 p-3 text-sm text-[#C87500]">
                {error}
              </div>
            )}
            {linkInfo && (
              <form onSubmit={handleLinkGoogle}>
                <FieldGroup>
                  <Field>
                    <div className="flex items-center">
                      <FieldLabel htmlFor="linkPassword" className="font-medium text-gray-700 text-sm">Password</FieldLabel>
                      <button
                        type="button"
                        onClick={() => setShowForgotPassword(true)}
                        className="ml-auto inline-block text-xs text-[#0F6B3E] underline-offset-4 hover:text-[#1FAE5B] hover:underline"
                      >
                        Forgot your password?
                      </button>
                    </div>
                    <Input
                      id="linkPassword"
                      type="password"
                      autoComplete="current-password"
                      value={linkPassword}
                      onChange={(e) => { setLinkPassword(e.target.value); setError(null) }}
                      disabled={isLoading}
                      autoFocus
                      required
                      className="rounded-lg border border-gray-200 bg-gray-50/50 text-gray-900 focus:bg-white focus:border-[#0F6B3E] focus:ring-[#0F6B3E]/20 transition-colors"
                    />
                  </Field>
                  {linkInfo.twoFactor && (
                    <Field>
                      <FieldLabel htmlFor="linkCode" className="font-medium text-gray-700 text-sm">Authentication code</FieldLabel>
                      <Input
                        id="linkCode"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={8}
                        placeholder="123456"
                        value={linkCode}
                        onChange={(e) => { setLinkCode(e.target.value); setError(null) }}
                        disabled={isLoading}
                        required
                        className="rounded-lg border border-gray-200 bg-gray-50/50 text-gray-900 placeholder:text-gray-400 focus:bg-white focus:border-[#0F6B3E] focus:ring-[#0F6B3E]/20 transition-colors text-center text-lg tracking-widest"
                      />
                      <p className="text-xs text-gray-500 mt-1">You can also use one of your backup codes.</p>
                    </Field>
                  )}
                  <Field className="space-y-2 sm:space-y-3 pt-4">
                    <Button
                      type="submit"
                      disabled={isLoading}
                      className="h-10 sm:h-11 w-full text-sm sm:text-base bg-[#1FAE5B] text-white font-semibold rounded-lg shadow-md hover:bg-[#17a04e] hover:shadow-lg transition-all disabled:opacity-50"
                    >
                      {isLoading ? "Connecting..." : "Connect Google and sign in"}
                    </Button>
                  </Field>
                </FieldGroup>
              </form>
            )}
            <button
              type="button"
              onClick={() => router.replace("/login")}
              className="mt-4 w-full text-center text-xs sm:text-sm text-[#0F6B3E] underline-offset-4 hover:text-[#1FAE5B] hover:underline"
            >
              Back to login
            </button>
          </CardContent>
        </Card>
        <ForgotPasswordModal isOpen={showForgotPassword} onClose={() => setShowForgotPassword(false)} />
      </div>
    )
  }

  if (step === "2fa") {
    return (
      <div className="flex flex-col gap-4 sm:gap-6 w-full max-w-sm sm:max-w-lg">
        <Card className={cn(className, "rounded-2xl shadow-lg p-6 sm:p-8 border border-[#0F6B3E]/15 bg-gradient-to-b from-white via-white to-[#0F6B3E]/5 relative overflow-hidden")} {...props}>
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-transparent via-[#1FAE5B] to-transparent" />
          <CardHeader className="gap-2 pb-2 pt-4">
            <CardTitle className="text-xl sm:text-2xl font-bold text-gray-900">Two-factor authentication</CardTitle>
            <CardDescription className="text-xs sm:text-sm text-gray-600">
              Enter the 6-digit code from your authenticator app
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-6">
            {error && (
              <div className="mb-6 rounded-lg border border-[#F4B740]/40 bg-[#F4B740]/8 p-3 text-sm text-[#C87500]">
                {error}
              </div>
            )}
            <form onSubmit={handleTwoFactorSubmit}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="twoFactorCode" className="font-medium text-gray-700 text-sm">
                    Authentication code
                  </FieldLabel>
                  <Input
                    id="twoFactorCode"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={8}
                    placeholder="123456"
                    value={twoFactorCode}
                    onChange={(e) => {
                      setTwoFactorCode(e.target.value)
                      setError(null)
                    }}
                    disabled={isLoading}
                    autoFocus
                    required
                    className="rounded-lg border border-gray-200 bg-gray-50/50 text-gray-900 placeholder:text-gray-400 focus:bg-white focus:border-[#0F6B3E] focus:ring-[#0F6B3E]/20 transition-colors text-center text-lg tracking-widest"
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    You can also use one of your backup codes.
                  </p>
                </Field>
                <Field className="space-y-2 sm:space-y-3 pt-4">
                  <Button
                    type="submit"
                    disabled={isLoading}
                    className="h-10 sm:h-11 w-full text-sm sm:text-base bg-[#1FAE5B] text-white font-semibold rounded-lg shadow-md hover:bg-[#17a04e] hover:shadow-lg transition-all disabled:opacity-50"
                  >
                    {isLoading ? "Verifying..." : "Verify"}
                  </Button>
                  <button
                    type="button"
                    onClick={() => {
                      setStep("credentials")
                      setTwoFactorCode("")
                      setError(null)
                    }}
                    className="w-full text-center text-xs sm:text-sm text-[#0F6B3E] underline-offset-4 hover:text-[#1FAE5B] hover:underline"
                  >
                    Back to login
                  </button>
                </Field>
              </FieldGroup>
            </form>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 sm:gap-6 w-full max-w-sm sm:max-w-lg">
      <Card className={cn(className, "rounded-2xl shadow-lg p-6 sm:p-8 border border-[#0F6B3E]/15 bg-gradient-to-b from-white via-white to-[#0F6B3E]/5 relative overflow-hidden")} {...props}>
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-transparent via-[#1FAE5B] to-transparent" />
        <CardHeader className="gap-2 pb-2 pt-4">
          <CardTitle className="text-xl sm:text-2xl font-bold text-gray-900">Sign in to Instroom</CardTitle>
          <CardDescription className="text-xs sm:text-sm text-gray-600">
            Choose your preferred login method
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-6">
          {error && (
            <div className="mb-6 rounded-lg border border-[#F4B740]/40 bg-[#F4B740]/8 p-3 text-sm text-[#C87500]">
              {error}
            </div>
          )}
          <form onSubmit={handleSubmit}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="email" className="font-medium text-gray-700 text-sm">
                  Email
                </FieldLabel>
                <Input
                  id="email"
                  type="email"
                  placeholder="m@example.com"
                  value={formData.email}
                  onChange={handleInputChange}
                  disabled={isLoading}
                  required
                  className="rounded-lg border border-gray-200 bg-gray-50/50 text-gray-900 placeholder:text-gray-400 focus:bg-white focus:border-[#0F6B3E] focus:ring-[#0F6B3E]/20 transition-colors"
                />
              </Field>
              <Field>
                <div className="flex items-center">
                  <FieldLabel htmlFor="password" className="font-medium text-gray-700 text-sm">
                    Password
                  </FieldLabel>
                  <button
                    type="button"
                    onClick={() => setShowForgotPassword(true)}
                    className="ml-auto text-xs text-[#0F6B3E] underline-offset-4 hover:text-[#1FAE5B] hover:underline"
                  >
                    Forgot your password?
                  </button>
                </div>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    value={formData.password}
                    onChange={handleInputChange}
                    disabled={isLoading}
                    required
                    className="rounded-lg border border-gray-200 bg-gray-50/50 pr-10 text-gray-900 placeholder:text-gray-400 focus:bg-white focus:border-[#0F6B3E] focus:ring-[#0F6B3E]/20 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-400 hover:text-[#0F6B3E]"
                  >
                    {showPassword ? <IconEyeOff size={16} /> : <IconEye size={16} />}
                  </button>
                </div>
                <label className="flex items-center gap-2 pt-1 text-sm text-gray-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    disabled={isLoading}
                    className="h-4 w-4 rounded border-gray-300 accent-[#1FAE5B]"
                  />
                  Remember me for 30 days
                </label>
              </Field>
              <Field className="space-y-2 sm:space-y-3 pt-4">
                <Button
                  type="submit"
                  disabled={isLoading}
                  className="h-10 sm:h-11 w-full text-sm sm:text-base bg-[#1FAE5B] text-white font-semibold rounded-lg shadow-md hover:bg-[#17a04e] hover:shadow-lg transition-all disabled:opacity-50"
                >
                  {isLoading ? "Signing in..." : "Sign in with Email"}
                </Button>
                <Button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={isLoading}
                  className="h-10 sm:h-11 w-full text-sm sm:text-base border-2 border-[#0F6B3E]/20 bg-[#0F6B3E]/5 text-[#0F6B3E] rounded-lg hover:bg-[#0F6B3E]/10 hover:border-[#0F6B3E]/40 transition-all font-medium"
                >
                  <svg className="mr-2 h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC02"/>
                    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                  </svg>
                  Sign in with Google
                </Button>
              </Field>
              <Field className="pt-2 border-t border-gray-100">
                <FieldDescription className="text-center text-xs sm:text-sm text-gray-600">
                  Don&apos;t have an account?{" "}
                  <a href="/signup" className="text-[#0F6B3E] hover:text-[#1FAE5B] font-semibold">
                    Sign up
                  </a>
                </FieldDescription>
              </Field>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
      <FieldDescription className="px-0 sm:px-6 text-center text-xs sm:text-sm text-[#1E1E1E]">
        By clicking continue, you agree to our{" "}
        <a href="/terms-of-service" className="text-[#2C8EC4] hover:text-[#1FAE5B] font-medium">
          Terms of Service
        </a>{" "}
        and{" "}
        <a href="/privacy" className="text-[#2C8EC4] hover:text-[#1FAE5B] font-medium">
          Privacy Policy
        </a>
        .
      </FieldDescription>

      <ForgotPasswordModal
        isOpen={showForgotPassword}
        onClose={() => {
          setShowForgotPassword(false)
          router.replace("/login")
        }}
      />
    </div>
  )
}