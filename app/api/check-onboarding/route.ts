import { NextRequest, NextResponse } from "next/server"
import { isOnboardingComplete } from "@/lib/onboarding-status"

export async function POST(req: NextRequest) {
  try {
    const { email } = await req.json()

    if (!email) {
      return NextResponse.json(
        { error: "Email is required" },
        { status: 400 }
      )
    }

    const isComplete = await isOnboardingComplete({ email: String(email).trim().toLowerCase() })

    return NextResponse.json({ isComplete }, { status: 200 })
  } catch (error) {
    console.error("Check onboarding error:", error)
    return NextResponse.json(
      { error: "Failed to check onboarding status" },
      { status: 500 }
    )
  }
}
