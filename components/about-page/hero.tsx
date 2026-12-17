import Image from "next/image";

export function AboutHero() {
  return (
    <section
      style={{
        paddingTop: "72px",
        background: "#F7F9F8",
        backgroundImage: "radial-gradient(circle, rgba(31,174,91,0.12) 1px, transparent 1px)",
        backgroundSize: "28px 28px",
        overflow: "hidden",
      }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 grid grid-cols-1 lg:grid-cols-[1fr_1.3fr] gap-10 lg:gap-12 items-center">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-full px-4 py-2 mb-6">
            <span className="w-1.5 h-1.5 bg-emerald-600 rounded-full" />
            <span className="text-xs font-bold uppercase tracking-widest text-emerald-700">
              Our Story
            </span>
          </div>

          <h1
            style={{
              fontFamily: "'Manrope', sans-serif",
              fontSize: "clamp(2rem, 6vw, 3.25rem)",
              fontWeight: 800,
              lineHeight: 1.08,
              letterSpacing: "-0.03em",
            }}
            className="text-zinc-900 mb-6"
          >
            Built from the{" "}
            <em style={{ fontStyle: "normal", color: "#1FAE5B" }}>
              inside
            </em>{" "}
            of influencer marketing.
          </h1>

          <p className="text-lg text-zinc-600 mb-8 leading-relaxed max-w-md">
            Instroom was born from 200+ campaigns, 100,000+ influencers, and
            the hard-won lessons of building what the industry actually needed —
            not another bloated platform.
          </p>

          {/* Three even columns rather than a wrapping flex row — wrapping left
              the third stat stranded on its own line with a dead gap beside the
              second one at mobile widths. */}
          <div className="grid grid-cols-3 gap-4 sm:gap-10 lg:gap-12">
            <div>
              <div
                style={{
                  fontFamily: "'Manrope', sans-serif",
                  fontSize: "26px",
                  fontWeight: 800,
                  color: "#1E1E1E",
                }}
              >
                200<span style={{ color: "#1FAE5B" }}>+</span>
              </div>
              <div className="text-xs text-zinc-600 font-medium mt-1">
                Campaigns run
              </div>
            </div>

            <div>
              <div
                style={{
                  fontFamily: "'Manrope', sans-serif",
                  fontSize: "26px",
                  fontWeight: 800,
                  color: "#1E1E1E",
                }}
              >
                100K<span style={{ color: "#1FAE5B" }}>+</span>
              </div>
              <div className="text-xs text-zinc-600 font-medium mt-1">
                Creator relationships managed
              </div>
            </div>

            <div>
              <div
                style={{
                  fontFamily: "'Manrope', sans-serif",
                  fontSize: "26px",
                  fontWeight: 800,
                  color: "#1E1E1E",
                }}
              >
                $10M<span style={{ color: "#1FAE5B" }}>+</span>
              </div>
              <div className="text-xs text-zinc-600 font-medium mt-1">
                Revenue generated
              </div>
            </div>
          </div>
        </div>

        {/* Visual column — sized and positioned exactly like .heroRight/.heroMockup on the homepage hero */}
        <div
          className="relative w-full min-w-0"
          style={{ display: "flex", alignItems: "center", justifyContent: "center", alignSelf: "start" }}
        >
          {/* floating accent circles, sit behind the card */}
          <div
            className="absolute rounded-full pointer-events-none"
            style={{
              top: "-20px",
              right: "-20px",
              width: "120px",
              height: "120px",
              background: "#E8F9EE",
              zIndex: -1,
            }}
          />
          <div
            className="absolute rounded-full pointer-events-none"
            style={{
              bottom: "-10px",
              left: "-10px",
              width: "60px",
              height: "60px",
              background: "#E8F9EE",
              zIndex: -1,
            }}
          />

          <div
            className="bg-white overflow-hidden flex flex-col w-full h-[260px] sm:h-[340px] lg:h-[440px] ml-0 lg:ml-[-35px] lg:w-[calc(100%-25px)] lg:scale-[1.04]"
            style={{
              borderRadius: "16px",
              boxShadow: "0 24px 64px rgba(15,107,62,0.14), 0 0 0 1px rgba(30,30,30,0.09)",
              position: "relative",
              transformOrigin: "right center",
            }}
          >
            <div className="relative flex-1 min-h-0">
              <Image
                src="/images/team-photo.jpg"
                alt="Instroom Team"
                fill
                priority
                className="object-cover"
                style={{ objectPosition: "center 25%" }}
              />
            </div>

            <div
              className="flex items-center justify-between shrink-0"
              style={{ padding: "20px 24px" }}
            >
              <div>
                <div
                  style={{
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "#1E1E1E",
                  }}
                >
                  Armful Media
                </div>
                <div
                  style={{
                    fontSize: "11px",
                    color: "#6B7280",
                    marginTop: "2px",
                  }}
                >
                  The agency behind Instroom
                </div>
              </div>
              <div
                style={{
                  background: "#E8F9EE",
                  borderRadius: "100px",
                  padding: "4px 12px",
                  fontSize: "11px",
                  fontWeight: 700,
                  color: "#1FAE5B",
                }}
              >
                5+ Years
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}