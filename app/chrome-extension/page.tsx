import type { Metadata } from "next"
import Link from "next/link"
import { MainHeader } from "@/components/shared/main-header"
import { MainFooter } from "@/components/shared/main-footer"
import { isExtensionProOnSale } from "@/lib/polar"

export const metadata: Metadata = {
  title: "Instroom Chrome Extension: Vet Instagram & TikTok Creators Free",
  description:
    "See a creator's engagement rate, followers and location right on Instagram and TikTok. Save the ones worth a message in one click. Free for your first 1,000 creators.",
  alternates: { canonical: "/chrome-extension" },
}

const CHROME_STORE_URL = "https://chromewebstore.google.com/detail/instroomio/ehgceomekjhamiakclkpgadphbenlmmj"

const FEATURES = [
  { title: "Engagement rate, worked out for you", body: "See if an audience actually shows up before you send a single message. No calculator, no spreadsheet formula." },
  { title: "Followers and location at a glance", body: "Know if a creator fits your market and your budget in the first five seconds on their page." },
  { title: "Instagram and TikTok, one panel", body: "Same numbers, same layout on both platforms. Compare creators across Instagram and TikTok without switching tools." },
  { title: "Save in one click", body: "Build your shortlist as you browse. No copy-paste, no lost tabs, no \u201cwho was that skincare creator?\u201d" },
]

const STEPS = [
  { title: "Add it to Chrome", body: "One click from the Chrome Web Store. Try it on 25 creators, no account needed." },
  { title: "Open any creator's profile", body: "On Instagram or TikTok. Their numbers appear right beside the page." },
  { title: "Save the good ones", body: "Sign up free with Google to save creators and unlock your full 1,000 profiles." },
]

const FAQS = [
  { q: "Is it really free?", a: "Yes. Your first 1,000 creator profiles cost nothing and need no credit card. It's a one-time allowance, so use it on real work." },
  { q: "Do I need an account?", a: "Not to try it. Your first 25 creators need no account. Sign up free with Google to save creators and use your full 1,000. No paid plan needed." },
  { q: "What happens when I reach 1,000?", a: "Creators you saved stay saved. To keep checking new ones, move to Extension Pro or an Instroom plan." },
  { q: "Is the extension included in my Instroom plan?", a: "Yes, on every plan. On Solo, Team and Agency there's no 1,000 cap, and you can send creators straight to your Pipeline. You never pay for the extension twice." },
  { q: "What does the extension read?", a: "Only the public profile you're viewing. It never posts, likes, follows or messages anyone for you." },
  { q: "Does it work on TikTok?", a: "Yes. Instagram and TikTok, in Chrome on desktop." },
  { q: "Extension Pro or the full Instroom workspace?", a: "Pro if you only research creators. Instroom if you also reach out, ship products and track sales. Moving from Pro to Instroom? We end your Pro plan and credit what's left." },
]

const CSS = `
.ce{font-family:var(--font-inter),Inter,sans-serif;color:#1E1E1E;background:#F4F7F5}
.ce h1,.ce h2,.ce h3{font-family:var(--font-manrope),Manrope,var(--font-inter),sans-serif}
.ce a.ce-link{color:#2C8EC4}.ce a.ce-link:hover{color:#1f6f9c}
.ce-wrap{max-width:1200px;margin:0 auto;padding:0 32px;box-sizing:border-box}
.ce-h2{font-size:44px;font-weight:800;line-height:1.12;margin:0;color:#0F6B3E;letter-spacing:-0.01em}
.ce-card{background:#fff;border:1px solid #e3e7e5;border-radius:16px;padding:28px}
.ce-muted{color:#52525b}
.ce-btn-primary{background:linear-gradient(90deg,#0F6B3E,#1FAE5B);color:#fff;text-decoration:none;border-radius:12px;font-weight:600;transition:filter .15s}
.ce-btn-primary:hover{filter:brightness(1.06);color:#fff}
.ce-btn-ghost{background:#fff;border:1.5px solid #e3e7e5;color:#1E1E1E;text-decoration:none;border-radius:12px;font-weight:600;transition:border-color .15s}
.ce-btn-ghost:hover{border-color:#1FAE5B;color:#1E1E1E}
.ce-sub a{color:#52525b;text-decoration:none}.ce-sub a:hover{color:#0F6B3E}
.ce-faq summary{list-style:none;cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:16px;font-weight:600;font-size:16px}
.ce-faq summary::-webkit-details-marker{display:none}
.ce-faq summary::after{content:"+";font-size:20px;color:#1FAE5B;font-weight:500}
.ce-faq[open] summary::after{content:"\\2212"}
@media (max-width:720px){
  .ce-wrap{padding:0 20px}.ce-hide-sm{display:none !important}
  .ce-h1{font-size:40px !important}.ce-h2{font-size:32px}
  .ce-float{position:static !important;width:auto !important;margin-top:16px}
}
`

function GreenRule() {
  return <div style={{ width: 32, height: 2, background: "#1FAE5B" }} />
}

export default function ChromeExtensionPage() {
  return (
    <div className="ce">
      <style>{CSS}</style>
      <MainHeader />

      {/* Product sub-bar */}
      <div style={{ background: "#fff", borderBottom: "1px solid #e3e7e5" }}>
        <div className="ce-wrap ce-sub" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 54, gap: 16, flexWrap: "wrap", paddingTop: 6, paddingBottom: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 700, fontSize: 15 }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1FAE5B" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.5" /><path d="M12 3v5.5M4.5 16.5l5-2.5M19.5 16.5l-5-2.5" /></svg>
            Chrome Extension
            <span style={{ fontSize: 10, fontWeight: 700, padding: "3px 7px", borderRadius: 4, letterSpacing: ".04em", textTransform: "uppercase", background: "#f0faf4", color: "#0F6B3E", border: "1px solid #c5ead5" }}>Standalone</span>
          </div>
          <nav style={{ display: "flex", gap: 24, fontSize: 14, alignItems: "center", flexWrap: "wrap" }}>
            <a href="#features" className="ce-hide-sm">Features</a>
            <a href="#how" className="ce-hide-sm">How it works</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq" className="ce-hide-sm">FAQ</a>
            <a href={CHROME_STORE_URL} target="_blank" rel="noopener noreferrer" style={{ background: "#1FAE5B", color: "#fff", padding: "9px 14px", borderRadius: 10, fontWeight: 600 }}>Add to Chrome</a>
          </nav>
        </div>
      </div>

      {/* Hero */}
      <section style={{ background: "#F7F9F8" }}>
        <div className="ce-wrap" style={{ display: "flex", flexWrap: "wrap", gap: 56, alignItems: "center", paddingTop: 80, paddingBottom: 88 }}>
          <div style={{ flex: "1 1 460px", minWidth: 0 }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase", color: "#0F6B3E", background: "#e8f8ef", border: "1px solid #c5ead5", padding: "7px 14px", borderRadius: 999 }}>
              <span style={{ width: 7, height: 7, borderRadius: 4, background: "#1FAE5B" }} />
              Free Chrome extension for Instagram &amp; TikTok
            </div>
            <h1 className="ce-h1" style={{ fontSize: 56, fontWeight: 800, lineHeight: 1.08, margin: "22px 0 0", letterSpacing: "-0.02em" }}>
              Vet any creator <span style={{ color: "#1FAE5B" }}>without leaving</span> their profile.
            </h1>
            <p className="ce-muted" style={{ fontSize: 18, lineHeight: 1.6, margin: "22px 0 0", maxWidth: 540 }}>
              The Instroom Chrome Extension shows a creator&apos;s engagement rate, followers and location right on Instagram and TikTok. Save the ones worth a message in one click.
            </p>
            <div style={{ display: "flex", gap: 12, marginTop: 32, flexWrap: "wrap" }}>
              <a href={CHROME_STORE_URL} target="_blank" rel="noopener noreferrer" className="ce-btn-primary" style={{ padding: "15px 26px", fontSize: 16, boxShadow: "0 10px 24px rgba(31,174,91,.25)" }}>Add to Chrome — it&apos;s free</a>
              <a href="#pricing" className="ce-btn-ghost" style={{ padding: "14px 24px", fontSize: 16 }}>See pricing</a>
            </div>
            <p style={{ fontSize: 13, color: "#6b7280", margin: "16px 0 0" }}>Try it on 25 creators, no account needed · 1,000 free with a free account · No credit card</p>
          </div>

          {/* Product visual (sample data) */}
          <div style={{ flex: "1 1 420px", minWidth: 0, display: "flex", justifyContent: "center" }}>
            <div style={{ position: "relative", width: "100%", maxWidth: 500 }}>
              <div style={{ background: "#fff", border: "1px solid #e3e7e5", borderRadius: 16, padding: 24, boxShadow: "0 20px 48px rgba(15,107,62,.10)" }}>
                <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
                  <div style={{ width: 64, height: 64, borderRadius: 32, background: "#d8e2dc" }} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>sample.creator</div>
                    <div style={{ fontSize: 13, color: "#6b7280" }}>Skincare · Austin, TX</div>
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6, marginTop: 20 }}>
                  {Array.from({ length: 6 }, (_, i) => (
                    <div key={i} style={{ aspectRatio: "1 / 1", background: i % 2 ? "#e1e8e4" : "#e9eeeb", borderRadius: 6 }} />
                  ))}
                </div>
              </div>
              <div className="ce-float" style={{ position: "absolute", right: -12, top: 56, width: 250, background: "#fff", border: "1px solid #e3e7e5", borderRadius: 14, padding: 18, boxShadow: "0 12px 32px rgba(15,107,62,.16)" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12, fontWeight: 700, color: "#0F6B3E" }}>
                  INSTROOM <span style={{ fontWeight: 500, color: "#6b7280" }}>Sample data</span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12, marginTop: 14 }}>
                  <div><div style={{ fontSize: 11, color: "#6b7280" }}>Engagement rate</div><div style={{ fontSize: 22, fontWeight: 700, color: "#1FAE5B" }}>4.8%</div></div>
                  <div><div style={{ fontSize: 11, color: "#6b7280" }}>Followers</div><div style={{ fontSize: 22, fontWeight: 700 }}>38.2K</div></div>
                  <div><div style={{ fontSize: 11, color: "#6b7280" }}>Location</div><div style={{ fontSize: 14, fontWeight: 600 }}>United States</div></div>
                  <div><div style={{ fontSize: 11, color: "#6b7280" }}>Platform</div><div style={{ fontSize: 14, fontWeight: 600 }}>Instagram</div></div>
                </div>
                <div style={{ textAlign: "center", marginTop: 16, background: "#1FAE5B", color: "#fff", padding: 11, borderRadius: 10, fontWeight: 600, fontSize: 14 }}>Save creator</div>
                <div style={{ fontSize: 11, color: "#6b7280", marginTop: 10, textAlign: "center" }}>642 of 1,000 free profiles used</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Proof strip */}
      <section style={{ background: "#fff", borderTop: "1px solid #e3e7e5", borderBottom: "1px solid #e3e7e5" }}>
        <div className="ce-wrap" style={{ display: "flex", flexWrap: "wrap", gap: "24px 48px", alignItems: "center", justifyContent: "space-between", paddingTop: 28, paddingBottom: 28 }}>
          <p style={{ margin: 0, fontSize: 15, maxWidth: 420, lineHeight: 1.5 }}>
            <strong>Built by people who&apos;ve done the work.</strong> Our agency team uses this extension every day on client campaigns.
          </p>
          <div style={{ display: "flex", gap: 40, flexWrap: "wrap" }}>
            {[["200+", "campaigns managed"], ["100K+", "creators in our network"], ["5+ yrs", "in influencer marketing"]].map(([n, l]) => (
              <div key={l}>
                <div style={{ fontFamily: "var(--font-manrope), Manrope, sans-serif", fontWeight: 800, fontSize: 26, color: "#0F6B3E" }}>{n}</div>
                <div style={{ fontSize: 13, color: "#6b7280" }}>{l}</div>
              </div>
            ))}
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "#6b7280", flexBasis: "100%" }}>Internal numbers from our own agency, Armful Media. Not Instroom customer data.</p>
        </div>
      </section>

      {/* Pain */}
      <section>
        <div className="ce-wrap" style={{ paddingTop: 96, paddingBottom: 40, textAlign: "center" }}>
          <h2 className="ce-h2" style={{ margin: "0 auto", maxWidth: 760 }}>Finding creators isn&apos;t the hard part. Checking them one by one is.</h2>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 10, marginTop: 36, fontSize: 15 }}>
            {["Open the profile", "Scroll 12 posts", "Do the engagement math", "Copy the details into a sheet"].map(s => (
              <span key={s} style={{ background: "#fff", border: "1px solid #e3e7e5", padding: "10px 16px", borderRadius: 999 }}>{s}</span>
            ))}
            <span style={{ background: "#FDF3DE", border: "1px solid #F4B740", padding: "10px 16px", borderRadius: 999, fontWeight: 600 }}>Repeat 50 times</span>
          </div>
          <p className="ce-muted" style={{ fontSize: 18, margin: "32px auto 0", maxWidth: 620, lineHeight: 1.55 }}>The extension does the checking while you browse. You just decide who&apos;s worth it.</p>
        </div>
      </section>

      {/* Features */}
      <section id="features" style={{ scrollMarginTop: 24 }}>
        <div className="ce-wrap" style={{ paddingTop: 48, paddingBottom: 96 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 20 }}>
            {FEATURES.map(f => (
              <div key={f.title} className="ce-card">
                <GreenRule />
                <h3 style={{ margin: "16px 0 0", fontSize: 19, color: "#0F6B3E" }}>{f.title}</h3>
                <p className="ce-muted" style={{ margin: "10px 0 0", fontSize: 15, lineHeight: 1.6 }}>{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how" style={{ background: "#fff", borderTop: "1px solid #e3e7e5", borderBottom: "1px solid #e3e7e5", scrollMarginTop: 24 }}>
        <div className="ce-wrap" style={{ paddingTop: 88, paddingBottom: 88 }}>
          <h2 className="ce-h2" style={{ textAlign: "center" }}>Set up in under a minute.</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 20, marginTop: 48 }}>
            {STEPS.map((s, i) => (
              <div key={s.title} style={{ border: "1px solid #e3e7e5", borderRadius: 16, padding: 28 }}>
                <div style={{ width: 32, height: 32, borderRadius: 16, background: "#e8f8ef", color: "#1FAE5B", fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", justifyContent: "center" }}>{i + 1}</div>
                <h3 style={{ fontSize: 19, margin: "16px 0 0" }}>{s.title}</h3>
                <p className="ce-muted" style={{ fontSize: 15, lineHeight: 1.6, margin: "8px 0 0" }}>{s.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" style={{ scrollMarginTop: 24 }}>
        <div className="ce-wrap" style={{ paddingTop: 96, paddingBottom: 96 }}>
          <h2 className="ce-h2" style={{ textAlign: "center" }}>Start free. Pay when it&apos;s paying off.</h2>
          <p className="ce-muted" style={{ textAlign: "center", fontSize: 17, margin: "14px auto 0", maxWidth: 600 }}>Use it for your first 1,000 creators on us. Upgrade when the extension is part of your week.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 20, marginTop: 48, alignItems: "stretch" }}>

            <div style={{ background: "#fff", border: "1px solid #e3e7e5", borderRadius: 16, padding: 32, display: "flex", flexDirection: "column" }}>
              <div style={{ fontWeight: 700, fontSize: 18 }}>Free</div>
              <div style={{ fontSize: 14, color: "#6b7280", marginTop: 4 }}>Try it on real creators</div>
              <div style={{ fontFamily: "var(--font-manrope), Manrope, sans-serif", fontWeight: 800, fontSize: 40, marginTop: 20 }}>$0</div>
              <ul style={{ paddingLeft: 18, fontSize: 15, lineHeight: 1.9, margin: "20px 0 0", flexGrow: 1 }}>
                <li>1,000 creator profiles, one time</li><li>Engagement rate, followers, location</li><li>Instagram and TikTok</li><li>Save creators in one click</li>
              </ul>
              <a href={CHROME_STORE_URL} target="_blank" rel="noopener noreferrer" style={{ marginTop: 28, textAlign: "center", border: "1.5px solid #1FAE5B", color: "#0F6B3E", textDecoration: "none", padding: 13, borderRadius: 12, fontWeight: 600 }}>Add to Chrome</a>
            </div>

            <div style={{ background: "#fff", border: "2px solid #1FAE5B", borderRadius: 16, padding: 32, display: "flex", flexDirection: "column", position: "relative", boxShadow: "0 16px 40px rgba(31,174,91,.12)" }}>
              <div style={{ position: "absolute", top: -13, left: 32, background: "#1FAE5B", color: "#fff", fontSize: 12, fontWeight: 700, padding: "4px 10px", borderRadius: 999 }}>For daily research</div>
              <div style={{ fontWeight: 700, fontSize: 18 }}>Extension Pro</div>
              <div style={{ fontSize: 14, color: "#6b7280", marginTop: 4 }}>For people who vet creators every week</div>
              <div style={{ marginTop: 20 }}>
                <span style={{ fontFamily: "var(--font-manrope), Manrope, sans-serif", fontWeight: 800, fontSize: 40 }}>$7</span>
                <span style={{ fontSize: 15, color: "#6b7280" }}> /month, billed yearly</span>
              </div>
              <div style={{ fontSize: 13, color: "#6b7280", marginTop: 4 }}>$9 billed monthly</div>
              <ul style={{ paddingLeft: 18, fontSize: 15, lineHeight: 1.9, margin: "20px 0 0", flexGrow: 1 }}>
                <li>Everything in Free</li><li>No 1,000-profile cap (fair use)</li><li>Email support</li>
              </ul>
              {isExtensionProOnSale() ? (
                <Link href="/signup?next=/extension/pro" className="ce-btn-primary" style={{ marginTop: 28, textAlign: "center", padding: 14 }}>Get Extension Pro</Link>
              ) : (
                <div style={{ marginTop: 28, textAlign: "center", padding: 14, borderRadius: 12, fontWeight: 600, background: "#eef2f0", color: "#6b7280" }}>Coming soon</div>
              )}
              <div style={{ fontSize: 13, color: "#6b7280", textAlign: "center", marginTop: 10 }}>Cancel anytime · 7-day money-back</div>
            </div>

            <div style={{ background: "#0F6B3E", color: "#fff", borderRadius: 16, padding: 32, display: "flex", flexDirection: "column" }}>
              <div style={{ fontWeight: 700, fontSize: 18 }}>Full Instroom workspace</div>
              <div style={{ fontSize: 14, color: "#cdebd9", marginTop: 4 }}>Extension included · Pipeline · Inbox · Shopify sales</div>
              <div style={{ marginTop: 20 }}>
                <span style={{ fontSize: 15, color: "#cdebd9" }}>from </span>
                <span style={{ fontFamily: "var(--font-manrope), Manrope, sans-serif", fontWeight: 800, fontSize: 40 }}>$15</span>
                <span style={{ fontSize: 15, color: "#cdebd9" }}> /month, billed yearly</span>
              </div>
              <div style={{ fontSize: 13, color: "#cdebd9", marginTop: 4 }}>Solo plan · $19 billed monthly</div>
              <ul style={{ paddingLeft: 18, fontSize: 15, lineHeight: 1.9, margin: "20px 0 0", flexGrow: 1 }}>
                <li>The extension, included on every plan</li><li>Send creators straight to your Pipeline</li><li>Inbox with Gmail or Outlook</li><li>2,000 new creators a month</li>
              </ul>
              <Link href="/pricing" style={{ marginTop: 28, textAlign: "center", background: "#fff", color: "#0F6B3E", textDecoration: "none", padding: 14, borderRadius: 12, fontWeight: 700 }}>Compare Instroom plans</Link>
            </div>
          </div>
          <p style={{ textAlign: "center", fontSize: 14, color: "#6b7280", margin: "24px 0 0" }}>
            Running campaigns, not just research? <Link href="/pricing" className="ce-link">Compare every Instroom plan →</Link>
          </p>
        </div>
      </section>

      {/* Bridge to main product */}
      <section style={{ background: "#fff", borderTop: "1px solid #e3e7e5", borderBottom: "1px solid #e3e7e5" }}>
        <div className="ce-wrap" style={{ display: "flex", flexWrap: "wrap", gap: 32, alignItems: "center", justifyContent: "space-between", paddingTop: 64, paddingBottom: 64 }}>
          <div style={{ flex: "1 1 480px", minWidth: 0 }}>
            <h2 style={{ fontSize: 32, fontWeight: 800, margin: 0, color: "#0F6B3E" }}>Your shortlist is step one. Instroom is the system.</h2>
            <p className="ce-muted" style={{ fontSize: 17, lineHeight: 1.6, margin: "14px 0 0" }}>When research turns into outreach, shipping and sales, Instroom picks up where the extension stops: pipeline, inbox, Shopify sales and client-ready reports in one workspace.</p>
          </div>
          <Link href="/landing-nav/features" style={{ color: "#1FAE5B", fontWeight: 600, textDecoration: "none", fontSize: 16 }}>See what&apos;s inside Instroom →</Link>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" style={{ scrollMarginTop: 24 }}>
        <div className="ce-wrap" style={{ paddingTop: 96, paddingBottom: 96, maxWidth: 860 }}>
          <h2 className="ce-h2" style={{ textAlign: "center" }}>Questions you&apos;re probably asking.</h2>
          <div style={{ marginTop: 40, display: "flex", flexDirection: "column", gap: 12 }}>
            {FAQS.map(f => (
              <details key={f.q} className="ce-faq" style={{ background: "#fff", border: "1px solid #e3e7e5", borderRadius: 14, padding: "20px 24px" }}>
                <summary>{f.q}</summary>
                <p className="ce-muted" style={{ margin: "8px 0 0", fontSize: 15, lineHeight: 1.6 }}>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section style={{ background: "#1E1E1E", color: "#fff" }}>
        <div className="ce-wrap" style={{ textAlign: "center", paddingTop: 96, paddingBottom: 96 }}>
          <h2 className="ce-h2" style={{ color: "#fff" }}>Stop doing engagement math by hand.</h2>
          <p style={{ fontSize: 17, color: "#d4d4d8", margin: "16px 0 0" }}>Your next shortlist is one profile away.</p>
          <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap", marginTop: 32 }}>
            <a href={CHROME_STORE_URL} target="_blank" rel="noopener noreferrer" style={{ background: "#1FAE5B", color: "#fff", textDecoration: "none", padding: "16px 30px", borderRadius: 12, fontWeight: 700, fontSize: 16, boxShadow: "0 10px 28px rgba(31,174,91,.40)" }}>Add to Chrome — it&apos;s free</a>
            <a href="#pricing" style={{ border: "2px solid rgba(255,255,255,.4)", color: "#fff", textDecoration: "none", padding: "14px 26px", borderRadius: 12, fontWeight: 600, fontSize: 16 }}>See pricing</a>
          </div>
          <p style={{ fontSize: 13, color: "#a1a1aa", margin: "18px 0 0" }}>Try 25 creators with no account · 1,000 free · No credit card</p>
        </div>
      </section>

      <MainFooter />
    </div>
  )
}
