import { Button, Heading, Section, Text, Link } from "react-email"
import * as React from "react"
import { EmailLayout, colors, btn, bodyText, sectionLabel } from "./layout"

const APP_URL = process.env.NEXTAUTH_URL ?? "https://instroom.io"

interface WelcomeEmailProps {
  name: string
}

export default function WelcomeEmail({ name = "there" }: WelcomeEmailProps) {
  return (
    <EmailLayout preview={`Welcome to Instroom, ${name}! Your account is ready.`}>
      <Heading style={heading}>Welcome aboard, {name}.</Heading>

      <Text style={bodyText}>
        Your Instroom account is live. You now have everything you need to
        manage influencer partnerships, track campaigns, and move deals from
        outreach to posted — all in one place.
      </Text>

      {/* Sent before a plan is picked, so it must be true for everyone. */}
      <Section style={startBox}>
        <Text style={startTitle}>Start free on Basic</Text>
        <Text style={startText}>
          Free forever. No credit card required. Set up your first workspace now
          and upgrade when you need more.
        </Text>
        <Button href={`${APP_URL}/dashboard`} style={btn}>
          Open Instroom
        </Button>
        <Text style={plansLink}>
          <Link href={`${APP_URL}/choose-plan`} style={inlineLink}>
            See plans
          </Link>
        </Text>
      </Section>

      {/* Feature list */}
      <Text style={sectionLabel}>What's waiting for you</Text>
      {[
        "Manage influencer partnerships end-to-end",
        "Track campaign performance with live analytics",
        "Organize your pipeline from outreach to post",
        "Scale your influencer marketing efforts",
      ].map((feature) => (
        <Text key={feature} style={featureItem}>
          <span style={{ color: colors.brand, marginRight: "8px" }}>✦</span>
          {feature}
        </Text>
      ))}

      <Text style={helpText}>
        Questions? Email us at{" "}
        <Link href="mailto:support@instroom.io" style={inlineLink}>
          support@instroom.io
        </Link>
        .
      </Text>
    </EmailLayout>
  )
}

// ── Styles ────────────────────────────────────────────────────────────────────

const heading = {
  color:      colors.ink,
  fontSize:   "24px",
  fontWeight: "700",
  lineHeight: "1.3",
  margin:     "0 0 16px 0",
}

const startBox = {
  backgroundColor: colors.subtle,
  borderRadius:    "10px",
  padding:         "24px 20px",
  margin:          "24px 0",
  textAlign:       "center" as const,
}

const startTitle = {
  color:      colors.ink,
  fontSize:   "18px",
  fontWeight: "700",
  lineHeight: "1.4",
  margin:     "0 0 8px 0",
}

const startText = {
  color:      colors.ink,
  fontSize:   "14px",
  lineHeight: "1.6",
  margin:     "0 0 20px 0",
}

const plansLink = {
  fontSize:   "13px",
  lineHeight: "1.6",
  margin:     "14px 0 0 0",
}

const featureItem = {
  color:      colors.ink,
  fontSize:   "14px",
  lineHeight: "1.6",
  margin:     "0 0 8px 0",
}

const helpText = {
  color:      colors.muted,
  fontSize:   "13px",
  lineHeight: "1.6",
  margin:     "24px 0 0 0",
}

const inlineLink = {
  color:          colors.brand,
  textDecoration: "underline",
}