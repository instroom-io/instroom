import type { Metadata } from "next"
import { MainHeader } from "@/components/shared/main-header"
import { MainFooter } from "@/components/shared/main-footer"
import { FaqSection } from "@/components/shared/faq-section"
import { FAQS } from "@/lib/faqs"

export const metadata: Metadata = {
  title: "FAQ: Common Questions About Instroom",
  description:
    "Answers about getting started, importing creators, plans, data security and what's still being built in Instroom, the influencer CRM for brands.",
  alternates: { canonical: "/faq" },
}

const faqJsonLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQS.map((f) => ({
    "@type": "Question",
    name: f.q,
    acceptedAnswer: { "@type": "Answer", text: f.a },
  })),
}

export default function FaqPage() {
  return (
    <div className="font-sans bg-white text-zinc-900">
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap');`}</style>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }} />
      <MainHeader />
      <FaqSection asPage />
      <MainFooter />
    </div>
  )
}
