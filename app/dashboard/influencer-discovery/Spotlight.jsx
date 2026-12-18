"use client";
import React from "react";
import {
  UserRound,
  Layers,
  Copy,
  Mail,
  Plus,
  Loader2,
  RefreshCw,
  Check,
  ArrowUpRight,
  BadgeCheck,
  X,
} from "lucide-react";
export default Spotlight;
// Pass null as creator to close the drawer. onRefresh may be asynchronous.
// The parent owns list membership and updates creator after fetching new data.
function Spotlight({
  creator,
  onClose,
  onRefresh,
  onAddToList,
  isSaved = false,
}) {
  const dialog = React.useRef(null);
  const titleId = React.useId();
  const [feedback, notify] = React.useState("");
  const [pending, setPending] = React.useState("");
  React.useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, [!!creator]);
  React.useEffect(() => {
    if (!feedback) return;
    const id = setTimeout(() => notify(""), 2200);
    return () => clearTimeout(id);
  }, [feedback]);
  if (!creator) return null;
  const handle = (creator.handle || creator.name || "").replace(/^@/, "");
  const c = {
    ...creator,
    name: creator.name || handle || "Creator",
    handle: "@" + handle,
    platform:
      { instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube" }[
        creator.platform?.toLowerCase()
      ] || "Instagram",
    country: /^[a-z]{2}$/i.test(creator.country || "") ? creator.country.toLowerCase() : "",
    tags: creator.tags || creator.nicheTags || [],
  };
  const tags = Array.isArray(c.tags) ? c.tags : c.tags.split(/ • |, */);
  const email = c.email;
  const close = () => onClose();
  const run = async (key, fn) => {
    setPending(key);
    try {
      await fn(creator);
      if (key === "refresh") notify("Profile refreshed");
    } catch {
      notify("Action failed. Please try again.");
    } finally {
      setPending("");
    }
  };
  const logo = (n) =>
    !n ? (
      <Layers />
    ) : (
      <span className={"logo " + n} role="img" aria-label={n} title={n}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {n === "Instagram" ? (
            <g stroke="white" strokeWidth="2" fill="none">
              <rect x="3" y="3" width="18" height="18" rx="5" />
              <circle cx="12" cy="12" r="4.3" />
              <circle cx="17.5" cy="6.5" r="1.2" fill="white" stroke="none" />
            </g>
          ) : n === "YouTube" ? (
            <>
              <rect x="0" y="4" width="24" height="16" rx="5" fill="#ff0033" />
              <path fill="white" d="M10 8v8l7-4z" />
            </>
          ) : (
            ["#25f4ee", "#fe2c55", "white"].map((color, i) => (
              <path
                key={color}
                transform={["translate(-.8 -.6)", "translate(.8 .6)", ""][i]}
                fill={color}
                d="M13 2h3.5c.2 3 2.2 5.2 5.2 5.4V11a9 9 0 0 1-5.2-1.8v6.4a6.5 6.5 0 1 1-7-6.4v3.6a2.9 2.9 0 1 0 3.5 2.8Z"
              />
            ))
          )}
        </svg>
      </span>
    );
  const url =
    {
      Instagram: "https://www.instagram.com/",
      TikTok: "https://www.tiktok.com/@",
      YouTube: "https://www.youtube.com/@",
    }[c.platform] + encodeURIComponent(handle);
  const avatar = (
    <div className="face">
      <div>
        <UserRound aria-hidden="true" />
        {c.avatarUrl && (
          <img
            key={c.avatarUrl}
            referrerPolicy="no-referrer"
            src={c.avatarUrl}
            alt=""
            onError={(e) => (e.target.hidden = true)}
          />
        )}
      </div>
      {logo(c.platform)}
    </div>
  );
  const title = (
    <div className="who">
      <h2 id={titleId}>
        {c.name}
        {c.verified && <BadgeCheck fill="#2589ef" color="white" />}
      </h2>
      <span>{c.handle}</span>
    </div>
  );
  const meta = (
    <div className="location">
      {c.country && (
        <img
          src={"https://flagcdn.com/24x18/" + c.country + ".png"}
          alt=""
          width="17"
        />
      )}
      {c.countryName || (c.country &&
        new Intl.DisplayNames(["en"], { type: "region" }).of(
          c.country.toUpperCase(),
        ))}
      {tags.filter(Boolean).map((t) => (
        <em key={t}>{t}</em>
      ))}
    </div>
  );
  const metrics = (
    <div className="numbers">
      {[
        ["Followers", c.followers],
        ["Engagement", c.engagementRate],
        ["Avg. views", c.avgViews],
      ]

        .map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <strong title={k === "Followers" || v == null ? undefined : k === "Engagement" ? c.engagementPosts == null ? "Influencers List" : "Meta · " + c.engagementPosts + " posts" : c.viewedVideos == null ? "Influencers List" : "Meta · " + c.viewedVideos + " videos"}>
              {v?.toLocaleString("en-US")}
              {v != null && k === "Engagement" ? "%" : ""}
            </strong>
          </div>
        ))}
    </div>
  );
  const link = (
    <a href={url} target="_blank" rel="noreferrer">
      {logo(c.platform)}Open {c.platform} profile
      <ArrowUpRight />
    </a>
  );
  const contact = (
    <div className="contact">
      <Mail />
      <div>
        <small>Contact email</small>
        {email ? <a href={"mailto:" + email}>{email}</a> : "Unavailable"}
      </div>
      {email && (
        <button
          type="button"
          title="Copy email"
          aria-label="Copy email"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(email);
              notify("Email copied");
            } catch {
              notify("Select the email to copy it");
            }
          }}
        >
          {feedback === "Email copied" ? <Check /> : <Copy />}
        </button>
      )}
    </div>
  );
  const postCode = c.lastPostUrl?.match(/^https:\/\/(?:www\.)?instagram\.com\/(?:p|reel|tv)\/([\w-]+)(?:[/?#]|$)/i)?.[1];
  const latest = (
    <div className="latest">
      <strong>Latest post</strong>
      <small>{c.lastPostUrl && c.latestPost
        ? <a href={c.lastPostUrl} target="_blank" rel="noreferrer">{c.latestPost} ↗</a>
        : c.latestPost || (c.postsCheckedAt ? "Unavailable" : "Unchecked")}</small>
      {postCode && <iframe
        title={`Latest Instagram post by ${c.handle}`}
        src={`https://www.instagram.com/p/${postCode}/embed/`}
        loading="lazy"
        allowFullScreen
      />}
    </div>
  );
  const bio = c.bio && <p>{c.bio}</p>;
  const top = (
    <div className="bar">
      <span>Creator profile</span>
      <button type="button" aria-label="Close profile" onClick={close}>
        <X />
      </button>
    </div>
  );
  return (
    <dialog
      className="instroom-spotlight"
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <style>{spotlightStyles}</style>
      <div className="sheet">
        <div className="scrollProfile">
          <div className="ribbon">{top}</div>
          <div className="middle">
            {avatar}
            {title}
            {meta}
            {bio}
            {metrics}
            {link}
            {contact}
            {latest}
          </div>
        </div>
        <footer>
          <button
            type="button"
            disabled={!!pending || !onRefresh}
            onClick={() => run("refresh", onRefresh)}
          >
            <RefreshCw />
            {pending === "refresh" ? "Refreshing…" : "Refresh"}
          </button>
          <button
            type="button"
            className="green"
            disabled={!!pending || isSaved || !onAddToList}
            aria-busy={pending === "save"}
            onClick={() => run("save", onAddToList)}
          >
            {isSaved ? (
              <>
                <Check />
                Added to list
              </>
            ) : (
              <>
                {pending === "save" ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Plus />}
                {pending === "save" ? "Adding…" : "Add to list"}
              </>
            )}
          </button>
        </footer>
        {feedback && (
          <div className="note" role="status">
            {feedback}
          </div>
        )}
      </div>
    </dialog>
  );
}
const spotlightStyles = `
body:has(dialog.instroom-spotlight[open]) {
  overflow: hidden;
}
dialog.instroom-spotlight * {
  box-sizing: border-box;
}
dialog.instroom-spotlight button,
dialog.instroom-spotlight span,
dialog.instroom-spotlight footer,
dialog.instroom-spotlight strong {
  display: flex;
  align-items: center;
  gap: 8px;
}
dialog.instroom-spotlight svg {
  width: 16px;
  height: 16px;
}
dialog.instroom-spotlight button {
  font: 500 13px system-ui;
  background: white;
  border: 1px solid #dfe5e2;
  border-radius: 9px;
  padding: 10px;
  color: #34483f;
  cursor: pointer;
  justify-content: center;
  white-space: nowrap;
}
dialog.instroom-spotlight button:hover {
  border-color: #0f6b3e;
}
dialog.instroom-spotlight button:disabled {
  opacity: 0.7;
  cursor: default;
}
dialog.instroom-spotlight .green {
  background: #0f6b3e;
  color: white;
  border-color: #0f6b3e;
}
dialog.instroom-spotlight h2,
dialog.instroom-spotlight strong {
  color: #182d23;
  letter-spacing: -0.035em;
  margin: 0;
}
dialog.instroom-spotlight h2 {
  font-weight: 700;
}
dialog.instroom-spotlight em {
  font: 550 11px system-ui;
}
dialog.instroom-spotlight small {
  display: block;
  font: 12px system-ui;
  letter-spacing: 0;
}
dialog.instroom-spotlight footer button {
  flex: 1;
}
dialog.instroom-spotlight .numbers {
  flex-wrap: wrap;
}
dialog.instroom-spotlight .logo {
  display: inline-grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  flex: none;
  vertical-align: middle;
}
dialog.instroom-spotlight .logo svg {
  height: 20px;
  width: 20px;
}
dialog.instroom-spotlight .logo.Instagram {
  background: radial-gradient(
    circle at 25% 105%,
    #ffd64c 4%,
    #ff4935 33%,
    #dd2186 59%,
    #733cda 89%
  );
}
dialog.instroom-spotlight .logo.TikTok {
  background: #101014;
}
dialog.instroom-spotlight .logo.YouTube {
  background: white;
}
dialog.instroom-spotlight .logo.YouTube svg {
  width: 23px;
  height: 23px;
}
dialog.instroom-spotlight {
  border: 0;
  background: none;
  padding: 0;
  width: min(432px, calc(100vw - 32px));
  max-width: none;
  max-height: calc(100dvh - 32px);
  margin: auto 24px auto auto;
  overflow: auto;
  color: #172b23;
  font: 14px/1.45 system-ui;
  scrollbar-width: thin;
}
dialog.instroom-spotlight::backdrop {
  background: #10251e66;
  backdrop-filter: blur(3px);
}
dialog.instroom-spotlight .sheet {
  background: white;
  border-radius: 21px;
  overflow: hidden;
  position: relative;
}
dialog.instroom-spotlight .bar,
dialog.instroom-spotlight .location,
dialog.instroom-spotlight .contact,
dialog.instroom-spotlight .idrow,
dialog.instroom-spotlight .middle > a,
dialog.instroom-spotlight .numbers {
  display: flex;
  align-items: center;
  gap: 10px;
}
dialog.instroom-spotlight .bar {
  justify-content: space-between;
  padding: 16px 21px;
  font-weight: 600;
}
dialog.instroom-spotlight .bar button,
dialog.instroom-spotlight .contact button {
  padding: 8px;
  border-radius: 50%;
}
dialog.instroom-spotlight .middle {
  padding: 0 24px 23px;
}
dialog.instroom-spotlight .face {
  width: 90px;
  height: 90px;
  position: relative;
  flex: none;
}
dialog.instroom-spotlight .face > div {
  position: absolute;
  inset: 0;
  background: #e3d5c0;
  border: 4px solid white;
  border-radius: 50%;
  overflow: hidden;
  display: grid;
  place-items: center;
  font-size: 27px;
  color: #594728;
}
dialog.instroom-spotlight .face img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
dialog.instroom-spotlight .face .logo {
  position: absolute;
  bottom: 4px;
  right: 3px;
  box-shadow: 0 0 0 3px white;
}
dialog.instroom-spotlight h2 {
  font-size: 24px;
  letter-spacing: -0.8px;
  overflow-wrap: anywhere;
}
dialog.instroom-spotlight .who span {
  font-size: 13px;
  color: #728179;
  margin-top: 2px;
}
dialog.instroom-spotlight .location {
  font-size: 13px;
  gap: 7px;
  flex-wrap: wrap;
  margin-top: 11px;
  color: #53645b;
}
dialog.instroom-spotlight .location em {
  background: #e8f5ed;
  color: #09663a;
  border-radius: 20px;
  padding: 4px 10px;
}
dialog.instroom-spotlight p {
  color: #62716a;
}
dialog.instroom-spotlight .numbers {
  margin: 20px 0;
  justify-content: space-around;
  text-align: center;
  border-radius: 14px;
  padding: 14px 8px;
  background: #f3f7f5;
}
dialog.instroom-spotlight .numbers strong {
  font-size: 21px;
  justify-content: center;
}
dialog.instroom-spotlight .numbers > div:only-child strong {
  font-size: 28px;
}
dialog.instroom-spotlight small {
  font-size: 12px;
  margin: 0;
  color: #627269;
}
dialog.instroom-spotlight a {
  color: #0f6b3e;
  text-decoration: none;
  font-weight: 550;
  overflow-wrap: anywhere;
}
dialog.instroom-spotlight .middle > a {
  justify-content: center;
  padding: 12px 0;
  font-size: 13px;
}
dialog.instroom-spotlight .middle > a:hover,
dialog.instroom-spotlight .contact a:hover {
  text-decoration: underline;
}
dialog.instroom-spotlight .middle > a .logo {
  scale: 0.8;
}
dialog.instroom-spotlight .contact {
  padding: 16px 0;
  border-block: 1px solid #e7ede9;
  text-align: left;
}
dialog.instroom-spotlight .contact > svg {
  width: 19px;
  height: 19px;
}
dialog.instroom-spotlight .contact > div {
  flex: 1;
  min-width: 0;
}
dialog.instroom-spotlight .contact button {
  border: none;
  background: #f3f6f4;
}
dialog.instroom-spotlight footer {
  padding-top: 20px;
}
dialog.instroom-spotlight footer button {
  padding: 13px 6px;
  border-radius: 11px;
}
dialog.instroom-spotlight footer .green {
  flex: 1.55;
}
dialog.instroom-spotlight .note {
  position: absolute;
  bottom: 78px;
  left: 50%;
  transform: translateX(-50%);
  background: #162e23;
  color: white;
  padding: 8px 15px;
  border-radius: 9px;
  font-size: 12px;
  white-space: nowrap;
}
dialog.instroom-spotlight .ribbon {
  height: 116px;
  background:
    repeating-radial-gradient(
      ellipse at 112% 130%,
      transparent 0 13px,
      #ffffff18 14px 15px,
      transparent 16px 22px
    ),
    linear-gradient(125deg, #073b29, #137b54 67%, #87bba0);
  color: white;
}
dialog.instroom-spotlight .ribbon button {
  background: #ffffff24;
  color: white;
  border: 0;
}
dialog.instroom-spotlight .middle {
  text-align: center;
}
dialog.instroom-spotlight .face {
  margin: -48px auto 9px;
  width: 100px;
  height: 100px;
}
dialog.instroom-spotlight .who span {
  display: none;
}
dialog.instroom-spotlight .location {
  justify-content: center;
}
dialog.instroom-spotlight .numbers {
  margin-bottom: 4px;
  background: none;
  border-block: 1px solid #e7ede9;
  border-radius: 0;
}
dialog.instroom-spotlight .numbers > div:only-child {
  display: flex;
  align-items: center;
  flex-direction: row-reverse;
  gap: 8px;
}
dialog.instroom-spotlight .numbers > div:only-child strong {
  font-size: 23px;
}
dialog.instroom-spotlight {
  position: fixed;
  inset: 0 0 0 auto;
  margin: 0;
  width: min(100vw, 432px);
  height: 100vh;
  height: 100dvh;
  max-height: none;
  border-radius: 0;
  background: white;
  overflow: visible;
  box-shadow: -14px 0 42px #10271c1a;
}
dialog.instroom-spotlight[open] {
  display: flex;
  flex-direction: column;
}
dialog.instroom-spotlight .sheet {
  border-radius: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}
dialog.instroom-spotlight .scrollProfile {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: #9bbaaa transparent;
  position: relative;
}
dialog.instroom-spotlight .sheet > footer {
  flex: none;
  margin: 0 22px;
  padding: 16px 0 max(16px, env(safe-area-inset-bottom));
  border-top: 1px solid #e4ebe7;
  background: white;
}
dialog.instroom-spotlight .latest {
  text-align: left;
  margin-top: 24px;
}
dialog.instroom-spotlight .latest strong,
dialog.instroom-spotlight .audienceLabel {
  font-size: 14px;
  letter-spacing: -0.15px;
  font-weight: 600;
}
dialog.instroom-spotlight .latest small {
  display: block;
  font-size: 13px;
  margin-top: 8px;
}
dialog.instroom-spotlight .latest iframe {
  display: block;
  width: 100%;
  height: 475px;
  border: 1px solid #e1ebe5;
  border-radius: 12px;
  margin-top: 12px;
}
dialog.instroom-spotlight .latest button { margin-top: 14px; }
@media (max-width: 670px) {
  dialog.instroom-spotlight .middle {
    padding-inline: 16px;
  }
  dialog.instroom-spotlight .numbers strong {
    font-size: 18px;
  }
  dialog.instroom-spotlight .sheet > footer {
    margin-inline: 16px;
  }
}
`;
