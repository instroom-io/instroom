"use client"

import { usePathname, useRouter } from "next/navigation"

type SettingsItem = {
  key: string
  label: string
  href: string
  icon: React.ReactNode
  /** Small pill after the label, e.g. "Beta" for an unreleased section. */
  badge?: string
}

type SettingsSection = {
  group: string
  items: SettingsItem[]
}

const settingsSections: SettingsSection[] = [
  {
    group: "Account",
    items: [
      {
        key: "profile",
        label: "Profile",
        href: "/dashboard/settings",
        icon: (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width={14} height={14}>
            <circle cx="8" cy="5" r="3" />
            <path d="M2 14c0-3.3 2.7-6 6-6s6 2.7 6 6" />
          </svg>
        ),
      },
      {
        key: "security",
        label: "Security",
        href: "/dashboard/settings/security",
        icon: (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width={14} height={14}>
            <rect x="4" y="7" width="8" height="7" rx="1.5" />
            <path d="M5 7V5a3 3 0 016 0v2" />
          </svg>
        ),
      },
      {
        key: "notifications",
        label: "Notifications",
        href: "/dashboard/settings/notifications",
        icon: (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width={14} height={14}>
            <path d="M8 2a5 5 0 00-5 5v3l-1 2h12l-1-2V7a5 5 0 00-5-5z" />
            <path d="M6.5 13a1.5 1.5 0 003 0" />
          </svg>
        ),
      },
      {
        key: "signature",
        label: "Email Signature",
        href: "/dashboard/settings/signature",
        icon: (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width={14} height={14}>
            <path d="M2 12.5c2-3 3.5-1 5-3s1-4 3-4 1 3 3 1" />
            <path d="M11 12.5h3" />
          </svg>
        ),
      },
    ],
  },
  {
    group: "Workspace",
    items: [
      {
        key: "branding",
        label: "Branding",
        href: "/dashboard/settings/branding",
        icon: (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width={14} height={14}>
            <circle cx="8" cy="8" r="6" />
            <circle cx="8" cy="8" r="2" />
          </svg>
        ),
      },
      {
        key: "collaborators",
        label: "Team & Collaborators",
        href: "/dashboard/settings/collaborators",
        icon: (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width={14} height={14}>
            <circle cx="6" cy="5" r="2.5" />
            <path d="M1 14c0-2.8 2.2-5 5-5" />
            <circle cx="11" cy="5" r="2.5" />
            <path d="M15 14c0-2.8-2.2-5-5-5" />
          </svg>
        ),
      },
      {
        key: "sops",
        label: "SOPs",
        href: "/dashboard/settings/sops",
        icon: (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width={14} height={14}>
            <rect x="3" y="1.5" width="10" height="13" rx="1.5" />
            <path d="M5.5 5h5M5.5 8h5M5.5 11h3" />
          </svg>
        ),
      },
      {
        key: "integrations",
        label: "Integrations",
        href: "/dashboard/settings/integrations",
        icon: (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width={14} height={14}>
            <path d="M6.5 9.5l3-3" />
            <path d="M7 4.5L8 3.5a2.5 2.5 0 113.5 3.5l-1 1" />
            <path d="M9 11.5L8 12.5a2.5 2.5 0 11-3.5-3.5l1-1" />
          </svg>
        ),
      },
      {
        key: "post-detection",
        label: "Post Detection",
        href: "/dashboard/settings/post-detection",
        icon: (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width={14} height={14}>
            <circle cx="8" cy="8" r="6.5" />
            <circle cx="8" cy="8" r="3.5" />
            <circle cx="8" cy="8" r="0.75" fill="currentColor" />
          </svg>
        ),
      },
      {
        key: "outreach",
        label: "Auto Outreach",
        href: "/dashboard/settings/outreach",
        icon: (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width={14} height={14}>
            <rect x="1.5" y="3.5" width="10" height="8" rx="1.5" />
            <path d="M1.5 5l5 3.5 5-3.5" />
            <path d="M13 6.5l2 1.5-2 1.5" />
          </svg>
        ),
      },
    ],
  },
  {
    group: "Plan",
    items: [
      {
        key: "billing",
        label: "Billing & Subscription",
        href: "/dashboard/settings/billing",
        icon: (
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width={14} height={14}>
            <rect x="1" y="4" width="14" height="9" rx="2" />
            <path d="M1 8h14" />
          </svg>
        ),
      },
    ],
  },
]

export function SettingsSidebar() {
  const pathname = usePathname()
  const router = useRouter()

  const cleanPath = pathname?.split("?")[0] ?? ""

  return (
    <div
      className="settings-nav sticky top-0 z-20 flex flex-row md:static md:flex-col flex-shrink-0 w-full md:w-[220px] overflow-x-auto md:overflow-y-auto overflow-y-hidden md:overflow-x-hidden border-b md:border-b-0 md:border-r border-black/[0.08]"
      style={{
        background: "#ffffff",
        alignSelf: "stretch",
      }}
    >
      <style>{`
        .settings-nav { scrollbar-width: none; -ms-overflow-style: none; scroll-snap-type: x proximity; -webkit-overflow-scrolling: touch; }
        .settings-nav::-webkit-scrollbar { display: none; }
        .settings-nav > div > [role="button"] { scroll-snap-align: start; }
        /* Active marker follows the strip's orientation */
        .settings-nav [data-active="true"] { box-shadow: inset 0 -2px 0 #1fae5b; }
        @media (min-width: 768px) {
          .settings-nav { scroll-snap-type: none; }
          .settings-nav [data-active="true"] { box-shadow: inset 2px 0 0 #1fae5b; }
        }
      `}</style>
      {/* Header */}
      <div className="hidden md:block" style={{ padding: "16px 20px 12px" }}>
        <p style={{ fontSize: 15, fontWeight: 700, color: "#1e1e1e", margin: 0 }}>
          Settings
        </p>
      </div>

      {/* Nav */}
      {settingsSections.map((section, si) => (
        <div key={section.group} className="flex flex-row md:flex-col flex-shrink-0" style={{ marginBottom: 0 }}>
          {si > 0 && (
            <div
              className="hidden md:block"
              style={{ height: "0.5px", background: "rgba(0,0,0,0.07)", margin: "8px 20px" }}
            />
          )}
          <p
            className="hidden md:block"
            style={{
              fontSize: "var(--sb-label-size)",
              fontWeight: 600,
              letterSpacing: "0.16em",
              textTransform: "uppercase",
              color: "#aaa",
              padding: "8px 20px 4px",
              margin: 0,
            }}
          >
            {section.group}
          </p>

          {section.items.map((item) => {
            const isActive =
              item.key === "profile"
                ? cleanPath === item.href
                : cleanPath === item.href || cleanPath.startsWith(item.href + "/")

            return (
              <div
                key={item.key}
                onClick={() => router.push(item.href)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && router.push(item.href)}
                data-active={isActive}
                className="flex items-center gap-2.5 whitespace-nowrap flex-shrink-0 px-4 min-h-11 md:min-h-0 md:px-5 md:py-[9px] text-[13px] md:text-[length:var(--sb-font-size)] md:leading-[var(--sb-line-height)]"
                style={{
                  cursor: "pointer",
                  fontWeight: isActive ? 600 : 500,
                  color: isActive ? "#1fae5b" : "#555",
                  background: isActive ? "#f0faf5" : "transparent",
                  transition: "background 0.12s, color 0.12s",
                  userSelect: "none",
                }}
                onMouseEnter={(e) => {
                  if (!isActive) {
                    ;(e.currentTarget as HTMLDivElement).style.background = "#f7f9f8"
                    ;(e.currentTarget as HTMLDivElement).style.color = "#1e1e1e"
                  }
                }}
                onMouseLeave={(e) => {
                  if (!isActive) {
                    ;(e.currentTarget as HTMLDivElement).style.background = "transparent"
                    ;(e.currentTarget as HTMLDivElement).style.color = "#555"
                  }
                }}
              >
                <span style={{ flexShrink: 0, opacity: isActive ? 1 : 0.6, display: "flex", alignItems: "center" }}>
                  {item.icon}
                </span>
                {item.label}
                {item.badge && (
                  <span
                    style={{
                      fontSize: 9, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase",
                      color: "#b45309", background: "#fef3c7", border: "1px solid #fde68a",
                      borderRadius: 999, padding: "1px 6px", lineHeight: 1.4,
                    }}
                  >
                    {item.badge}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}