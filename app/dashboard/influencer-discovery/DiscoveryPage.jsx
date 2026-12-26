"use client";
import ProfileScan from "./ProfileScan";
import Spotlight from "./Spotlight";
import NoResultsSimple from "./NoResultsSimple";
import { toast } from "sonner";
import { invalidateCache } from "@/lib/data-cache";
import { useBrandCapabilities } from "@/hooks/useBrandCapabilities";
import { createPortal } from "react-dom";
import React, { useState } from "react";
import {
  ArrowUpRight,
  History,
  Dumbbell,
  Flower2,
  Shirt,
  Utensils,
  Layers,
  MapPin,
  ChevronDown,
  ArrowRight,
  Users,
  ChartNoAxesCombined,
  Search,
  Plus,
  Check,
  Loader2,
  Mail,
  CalendarDays,
  Play,
  BadgeCheck,
  UserRound,
  X,
} from "lucide-react";
const countries = {
  us: "United States",
  gb: "United Kingdom",
  nl: "Netherlands",
  ca: "Canada",
  fr: "France",
  au: "Australia",
  de: "Germany",
  be: "Belgium",
};
const networks = ["Instagram", "TikTok", "YouTube"];
const followerLabel = n => Number(n) >= 1000 ? Number(n) / 1000 + "k" : n;
const fmt = (n) =>
  n == null ? "—" : n < 1000 ? String(n) : n < 1e6 ? +(n / 1000).toFixed(1) + "K" : +(n / 1e6).toFixed(1) + "M";

// Checks the last posts of these creators: 2 batches of 5 at once; the server pauses all checks if Meta rate-limits.
async function checkPosts(ids, brandId, f, progress, signal) {
  const batches = [];
  for (let i = 0; i < ids.length; i += 5) batches.push(ids.slice(i, i + 5));
  const total = batches.length;
  let done = 0, stop = false;
  progress?.({ label: "Checking Instagram posts", checked: 0, total });
  const worker = async () => {
    while (batches.length && !stop && !signal.aborted) {
      const batch = await fetch("/api/discovery/search", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...f, brandId, checkIds: batches.shift() }), signal,
      }).catch(() => null);
      const reply = batch?.ok ? await batch.json().catch(() => null) : null;
      if (!reply || reply.paused) stop = true;
      progress?.({ label: "Checking Instagram posts", checked: ++done, total });
    }
  };
  await Promise.all([worker(), worker()]);
}
// Searches the imported creator directory.
async function searchCreators(brandId, f, page = 1, progress, signal) {
  const res = await fetch("/api/discovery/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // checkFirst: when no match is confirmed yet, get only the ids to check back; the results come from the search after it.
    body: JSON.stringify({ ...f, page, brandId, checkFirst: !!progress }), signal,
  });
  let r = await res.json().catch(() => ({}));
  signal?.throwIfAborted();
  if (!res.ok) throw new Error(r.error || "Search failed.");
  // Confirmed matches show now; the other creators are checked behind them and the list then updates.
  const more = progress && !r.paused && r.needsCheck?.length && r.creators?.length ? r.needsCheck : null;
  if (progress && !r.paused && r.needsCheck?.length && !more) {
    await checkPosts(r.needsCheck, brandId, f, progress, signal);
    progress({ label: "Updating results" });
    signal?.throwIfAborted();
    r = await searchCreators(brandId, f, page, undefined, signal);
  }
  if (!Array.isArray(r.creators)) throw new Error("Search failed.");
  return {
    checkMore: more && (async signal => {
      await checkPosts(more, brandId, f, undefined, signal);
      return signal.aborted ? null : searchCreators(brandId, f, page, undefined, signal);
    }),
    incomplete: r.incomplete ?? (r.needsCheck?.length ? (r.paused ? "paused" : "partial") : false),
    total: r.total,
    page: r.page,
    pageSize: r.pageSize,
    creators: r.creators.map((c, i) => ({ ...c, i })),
    range: [f.min, f.max],
    minRate: f.rate,
    minViews: f.views,
  };
}
// Refreshes follower counts after results are shown, patching rows as batches return.
async function refreshFollowers(creators, onUpdate, signal) {
  const ids = creators.filter(c => c.needsFollowers).map(c => c.id);
  const batches = [];
  for (let i = 0; i < ids.length; i += 6) batches.push(ids.slice(i, i + 6));
  let paused = false;
  // 2 batches of 6 at once keeps Instroom API calls at 12, the same cap as photos.
  const worker = async () => {
    while (batches.length && !paused && !signal.aborted) {
      const batch = await fetch("/api/discovery/search", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ followerIds: batches.shift() }), signal,
      }).then(res => res.ok ? res.json() : null).catch(() => null);
      if (!batch) continue;
      if (batch.paused) paused = true;
      if (!signal.aborted && batch.followers) onUpdate(batch.followers, batch.rates || {}, batch.views || {}, batch.photos || {});
    }
  };
  await Promise.all([worker(), worker()]);
}
// Preload photos already saved in Discovery (capped at 1.5s) so the first paint has faces.
async function preparePhotos(creators, progress, controller) {
  const saved = creators.filter(c => c.avatarUrl);
  if (!saved.length) return;
  const { signal } = controller;
  let checked = 0;
  const report = () => progress({ label: "Loading profile pictures", checked, total: saved.length });
  report();
  await Promise.race([
    Promise.all(saved.map(async c => {
      const image = new Image();
      image.referrerPolicy = "no-referrer";
      image.src = c.avatarUrl;
      await image.decode().catch(() => {});
      if (!signal.aborted) { checked++; report(); }
    })),
    new Promise(resolve => setTimeout(resolve, 1500)),
    new Promise(resolve => signal.addEventListener("abort", resolve, { once: true })),
  ]);
}
// Looks up missing photos after results are shown, patching rows as batches return.
async function fetchMissingPhotos(creators, onUpdate, signal) {
  // Rows waiting on a stats refresh get their photo from that same Instroom call.
  const missing = creators.filter(c => !c.avatarUrl && !c.needsFollowers && /^(instagram|tiktok)$/i.test(c.platform)).map(c => c.id);
  let retries = 5;
  const worker = async () => {
    while (missing.length && !signal.aborted) {
      const ids = missing.splice(0, 6);
      let res = await fetch("/api/discovery/photos", {
        method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }),
      }).catch(() => null);
      if (res?.status === 503) {
        if (--retries < 0) return;
        missing.push(...ids);
        await new Promise(resolve => setTimeout(resolve, 3000));
        continue;
      }
      if (!res?.ok) { if ([401, 403].includes(res?.status)) return; continue; }
      const photos = await res.json().catch(() => []);
      if (!signal.aborted && photos.length) onUpdate(Object.fromEntries(photos.map(p => [p.id, p.avatarUrl])));
    }
  };
  await Promise.all([worker(), worker()]);
}

const zero = {
  p: "",
  q: "",
  c: [],
  rate: "",
  e: false,
  v: false,
  min: "",
  max: "",
  days: "",
  views: "",
  g: "",
};
function KeywordInput({ value, platform, onChange }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [active, setActive] = useState(-1);
  const id = React.useId();
  const query = value.trim();
  React.useEffect(() => {
    setItems([]);
    setActive(-1);
    if (!open || query.replace(/^@/, "").length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: query, platform });
        const res = await fetch("/api/discovery/suggestions?" + params, { signal: controller.signal });
        const data = res.ok ? await res.json() : [];
        if (!controller.signal.aborted && Array.isArray(data)) setItems(data);
      } catch {
        // Free text search still works when suggestions are unavailable.
      }
    }, 220);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, query, platform]);
  const visible = open && items.length > 0;
  const choose = item => {
    onChange(item);
    setOpen(false);
  };
  return (
    <div className="term">
      <Search />
      <input
        role="combobox" aria-label="Creator search" aria-autocomplete="list"
        aria-expanded={visible} aria-controls={visible ? id : undefined}
        aria-activedescendant={visible && active >= 0 ? id + active : undefined}
        autoComplete="off" placeholder="Search by keyword, niche or @username"
        value={value} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onChange={e => { onChange(e.target.value); setOpen(true); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter") {
            if (visible && active >= 0) { e.preventDefault(); choose(items[active]); }
            else setOpen(false);
          }
          if (visible && ["ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault();
            setActive(e.key === "ArrowDown" ? (active + 1) % items.length : active <= 0 ? items.length - 1 : active - 1);
          }
        }}
      />
      {visible && <div className="keywords" role="listbox" id={id} aria-label="Search suggestions">
        {items.map((item, i) => (
          <div key={item} role="option" id={id + i} aria-selected={active === i}
            onMouseDown={e => e.preventDefault()} onClick={() => choose(item)}>
            <Search /> {item} <small>{item.startsWith("@") ? "Creator" : "Niche"}</small>
          </div>
        ))}
      </div>}
    </div>
  );
}

export default function DiscoveryPage({ brandId }) {
  const { canManageInfluencers } = useBrandCapabilities(brandId);
  const [saving, setSaving] = useState(null);
  const canAdd = !!brandId && canManageInfluencers && !saving;
  const [f, setFilters] = useState(zero),
    [paging, setPaging] = useState({ total: 0, page: 1, pageSize: 30 }),
    [applied, setApplied] = useState(zero),
    [results, setResults] = useState([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [more, setMenu] = useState(false),
    [selected, setSelected] = useState([]),
    [saved, setSaved] = useState([]),
    [profile, setProfile] = useState(null),
    [refreshing, setRefreshing] = useState(null),
    [sort, setSort] = useState("");
  const update = (o) => setFilters({ ...f, ...o }),
    toggle = (a, x) => (a.includes(x) ? a.filter((y) => x !== y) : [...a, x]);
  React.useEffect(() => {
    const close = (e) => {
      if (!e.target.closest(".anchor")) setMenu(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  const [term, setTerm] = useState("");
  React.useEffect(() => {
    if (more !== "Country") setTerm("");
  }, [more]);
  const matches = Object.entries(countries).filter(([k, v]) =>
    [v, k, { us: "USA", gb: "UK", nl: "Holland" }[k] || ""].some((x) =>
      x.toLowerCase().includes(term.trim().toLowerCase()),
    ),
  );
  const logo = (n) =>
    !n ? (
      <Layers />
    ) : (
      <span className={"logo " + n.toLowerCase()} role="img" aria-label={n} title={n}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {n.toLowerCase() === "instagram" ? (
            <g stroke="white" strokeWidth="2" fill="none">
              <rect x="3" y="3" width="18" height="18" rx="5" />
              <circle cx="12" cy="12" r="4.3" />
              <circle cx="17.5" cy="6.5" r="1.2" fill="white" stroke="none" />
            </g>
          ) : n.toLowerCase() === "youtube" ? (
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
  const [progress, setProgress] = useState({});
  const [incomplete, setIncomplete] = useState(false);

  const rows = [...results].sort((a, b) => (sort ? (b[sort] ?? -1) - (a[sort] ?? -1) : 0));
  const { total, page, pageSize } = paging;
  const pageCount = Math.ceil(total / pageSize);
  const offset = (page - 1) * pageSize;
  const resultHeader = React.useRef(null);
  const photoController = React.useRef(null);
  React.useEffect(() => () => photoController.current?.abort(), []);
  const loadPage = async (filters, next) => {
    photoController.current?.abort();
    followerController.current?.abort();
    const controller = new AbortController();
    photoController.current = controller;
    // Never load forever: a search that hangs ends in the usual error message.
    const timer = setTimeout(() => controller.abort(new Error("The search took too long. Please try again.")), 120000);
    const result = await searchCreators(brandId, filters, next, setProgress, controller.signal)
      .finally(() => clearTimeout(timer));
    if (!controller.signal.aborted) {
      await preparePhotos(result.creators, setProgress, controller);
    }
    // The page was closed: don't start the follow-up lookups.
    controller.signal.throwIfAborted();
    return result;
  };
  const followerController = React.useRef(null);
  React.useEffect(() => () => followerController.current?.abort(), []);
  const showResults = ({ creators, total, page, pageSize, incomplete, checkMore, range = [], minRate, minViews }) => {
    followerController.current?.abort();
    const followers = new AbortController();
    followerController.current = followers;
    const bound = (v, none) => v === "" || v == null ? none : Number(v);
    const [lo, hi] = [bound(range[0], -Infinity), bound(range[1], Infinity)];
    const rateMin = bound(minRate, -Infinity), viewsMin = bound(minViews, -Infinity);
    // Fresh numbers can leave the follower, engagement or views range the search used; drop those rows.
    refreshFollowers(creators, (counts, rates, views, photos) => {
      const out = Object.keys(counts).filter(id => counts[id] < lo || counts[id] > hi || rates[id] < rateMin || views[id] < viewsMin);
      setResults(old => old.filter(c => !out.includes(c.id)).map(c => counts[c.id] == null ? c : {
        ...c, followers: counts[c.id], needsFollowers: false,
        ...(rates[c.id] ? { engagementRate: rates[c.id], engagementPosts: null } : {}),
        ...(views[c.id] ? { avgViews: views[c.id], viewedVideos: null } : {}),
        ...(photos[c.id] ? { avatarUrl: photos[c.id] } : {}),
      }));
      if (out.length) setPaging(p => ({ ...p, total: Math.max(0, p.total - out.length) }));
    }, followers.signal);
    fetchMissingPhotos(creators, urls => setResults(old => old.map(c =>
      urls[c.id] ? { ...c, avatarUrl: urls[c.id] } : c)), followers.signal);
    checkMore?.(followers.signal).then(updated => { if (updated && !followers.signal.aborted) showResults(updated); })
      .catch(() => { if (!followers.signal.aborted) setIncomplete(incomplete); });
    // The note about unverified dates waits until those checks are over.
    setIncomplete(checkMore ? false : incomplete);
    setSaved(old => [...new Set([...old, ...creators.filter(c => c.inList).map(c => c.id)])]);
    setSelected(old => old.filter(id => !creators.some(c => c.id === id && c.inList)));
    setResults(creators);
    setPaging({ total, page, pageSize });
  };
  const addToList = async (ids, bulk = false) => {
    if (!canAdd) return;
    const url = "/api/brand/" + encodeURIComponent(brandId) + "/influencers";
    let added = 0, existing = 0;
    try {
      // Each request checks the brand's remaining allowance.
      for (const id of new Set(ids)) {
        setSaving({ id, bulk });
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ influencer_id: id }),
        });
        if (res.status === 409) existing++;
        else if (res.status === 201) added++;
        else {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Could not add creator. Please retry.");
        }
        invalidateCache(url);
        setSaved(old => old.includes(id) ? old : [...old, id]);
        setSelected(old => old.filter(value => value !== id));
      }
      toast.success([added && added + " added to Influencers List", existing && existing + " already on the list"].filter(Boolean).join(" · "));
    } catch (err) {
      toast.error((added ? added + " added. " : "") + err.message);
    } finally {
      setSaving(null);
    }
  };
  const goToPage = async (next) => {
    if (busy || refreshing || next === page) return;
    setBusy(true);
    setError("");
    try {
      showResults(await loadPage(applied, next));
      requestAnimationFrame(() => resultHeader.current?.scrollIntoView({block: "start"}));
    } catch (err) {
      setError(err.message);
    } finally {
      setProgress({});
      setBusy(false);
    }
  };
  const refresh = async (c, source) => {
    setRefreshing(c.id);
    setError("");
    try {
      const response = await fetch("/api/discovery/refresh", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: c.id, source }), signal: AbortSignal.timeout(120000),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Refresh failed");
      const updated = await searchCreators(brandId, applied, page, undefined, AbortSignal.timeout(120000));
      showResults(updated);
      setProfile(current => current?.id === c.id
        ? updated.creators.find(row => row.id === c.id) || null : current);
    } catch (error) {
      if (profile) throw error;
      setError(error.message);
    } finally {
      setRefreshing(null);
    }
  };
  const card = (c) => {
    const profileUrl = c.url || (c.platform?.toLowerCase() === "instagram" ? `https://www.instagram.com/${c.handle}/` : null);
    const pic = (
      <div
        className="pic"
        style={{
          background: ["#efcfc1", "#bcd9cc", "#ded6ed", "#bed7ea"][c.i % 4],
        }}
        onClick={() => setProfile(c)}
      >
        <UserRound className="avatarFallback" aria-hidden="true" />
        {c.avatarUrl && <img
          key={c.avatarUrl}
          src={c.avatarUrl}
          referrerPolicy="no-referrer"
          onError={(e) => (e.target.style.display = "none")}
          alt=""
        />}
      </div>
    );
    const info = (
      <div className="info">
        <strong>
          {profileUrl ? <a href={profileUrl} target="_blank" rel="noopener noreferrer">{c.name}</a> : c.name}{" "}
          {c.verified && <BadgeCheck fill="#248ae7" color="white" />}
        </strong>
        <small>{profileUrl ? <a href={profileUrl} target="_blank" rel="noopener noreferrer">{c.handle}</a> : c.handle}</small>
      </div>
    );
    const flag = (
      <span>
        <img
          width="18"
          alt=""
          src={"https://flagcdn.com/24x18/" + c.country + ".png"}
          onError={(e) => (e.target.hidden = true)}
        />
        {countries[c.country] || c.countryName || "Unknown"}
      </span>
    );
    const mail = (
      <span style={{ color: c.email ? "#0f6b3e" : "#68736e" }}>
        {c.email ? <><Mail /> Email</> : "No email"}
      </span>
    );
    const platform = logo(c.platform);
    const stats = [
      fmt(c.followers),
      c.engagementRate == null ? null : <span title={c.engagementPosts == null ? "Influencers List" : `Meta · Average likes and comments per post ÷ followers · ${c.engagementPosts} posts`}>{c.engagementRate.toFixed(2)}%</span>,
      c.avgViews == null ? null : <span title={c.viewedVideos == null ? "Influencers List" : `Meta · Average across ${c.viewedVideos} videos`}>{fmt(c.avgViews)}</span>,
    ];
    const select = (
      <input
        type="checkbox"
        aria-label={"Select " + c.handle}
        disabled={!canAdd || saved.includes(c.id)}
        checked={selected.includes(c.id)}
        onChange={() => setSelected(toggle(selected, c.id))}
      />
    );
    const buttons = (
      <footer>
        {<button onClick={() => setProfile(c)}>View</button>}
        <button className="green" disabled={!canAdd || saved.includes(c.id)}
          aria-busy={saving?.id === c.id}
          title={!brandId ? "Select a brand first" : !canManageInfluencers ? "Requires permission to manage influencers" : undefined}
          onClick={() => addToList([c.id])}>
          {saving?.id === c.id ? (
            <><Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> Adding…</>
          ) : saved.includes(c.id) ? (
            <>
              <Check />
              Added
            </>
          ) : (
            <>
              <Plus />
              Add to list
            </>
          )}
        </button>
      </footer>
    );
    return (
        <tr key={c.id}>
          {[
            select,
            <span key="who">
              {pic}
              {info}
            </span>,
            platform,
            flag,
            ...stats,
            mail,
            buttons,
          ].map((x, i) => (
            <td key={i}>{x}</td>
          ))}
        </tr>
      );
  };
  const [home, setHome] = useState(true),
    [recent, remember] = useState([]);
  const presets = [
    ["Beauty", "Instagram", "us", Flower2],
    ["Fitness", "TikTok", "gb", Dumbbell],
    ["Fashion", "Instagram", "nl", Shirt],
    ["Food", "YouTube", "de", Utensils],
  ];
  const fill = (x) => {
    setFilters(x);
    setMenu(false);
    document.querySelector(".term input")?.focus();
  };
  const summary = (x) =>
    [
      x.p || "All platforms",
      x.c.map((k) => countries[k]).join(", "),
      x.min && followerLabel(x.min) + "+ followers",
      x.max && "Up to " + followerLabel(x.max) + " followers",
      x.rate && x.rate + "%+ engagement",
      x.e && "Has email",
      x.days && x.days + " days",
      x.views && x.views + "+ views",
      x.g,
      x.v && "Verified",
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <div className="instroom-discovery">
      <style>{styles}</style>
      <main className={home ? "home" : ""}>
        {home && (
          <div className="intro">
            <div className="marks">
              {["TikTok", "Instagram", "YouTube"].map((n) => (
                <div key={n}>{logo(n)}</div>
              ))}
            </div>
            <h2>Who are you looking for?</h2>
            <p>
              Search by niche, keyword or username across Instagram, TikTok and
              YouTube.
            </p>
          </div>
        )}
        <form
          className="finder"
          onKeyDown={(e) => {
            if (e.key === "Escape") setMenu(false);
          }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || refreshing) return;
            setMenu(false);
            setBusy(true);
            setHome(false);
            remember((old) =>
              [
                f,
                ...old.filter((x) => JSON.stringify(x) !== JSON.stringify(f)),
              ].slice(0, 5),
            );
            setError("");
            setResults([]);
            setPaging(old => ({ ...old, page: 1, total: 0 }));
            setApplied(f);
            try {
              const r = await loadPage(f, 1);
              showResults(r);
            } catch (err) {
              setError(err.message);
            }
            setSelected([]);
            setProgress({});
            setBusy(false);
          }}
        >
          <div className="searchrow">
            <div className="anchor network">
              <button
                type="button"
                aria-expanded={more === "platform"}
                onClick={() =>
                  setMenu(more === "platform" ? false : "platform")
                }
              >
                {logo(f.p)}
                {f.p || "All platforms"}
                <ChevronDown />
              </button>
              {more === "platform" && (
                <div className="popup">
                  {["", ...networks].map((n) => (
                    <button
                      type="button"
                      key={n}
                      aria-pressed={n === f.p}
                      onClick={() => {
                        update({ p: n });
                        setMenu(false);
                      }}
                    >
                      {logo(n)}
                      {n || "All platforms"}
                      {n === f.p && <Check />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <KeywordInput value={f.q} platform={f.p} onChange={q => update({ q })} />
            <button className="green" disabled={busy}>
              Search <ArrowRight />
            </button>
          </div>
          <div className="tools">
            {[
              ["Country", MapPin, !!f.c.length],
              ["Followers", Users, f.min || f.max],
              ["Gender", UserRound, f.g],
              ["Engagement", ChartNoAxesCombined, f.rate],
              ["Has email", Mail, f.e],
              ["Last post", CalendarDays, f.days],
              ["Avg. views", Play, f.views],
            ].map(([n, Icon, on]) => (
              <div className="anchor" key={n}>
                <button
                  type="button"
                  className={on || more === n ? "picked" : ""}
                  aria-expanded={n === "Has email" ? undefined : more === n}
                  onClick={() => {
                    if (n === "Has email") {
                      update({ e: !f.e });
                      setMenu(false);
                    } else setMenu(more === n ? false : n);
                  }}
                >
                  <Icon />
                  {n}
                  {n === "Has email" ? (
                    <i className={f.e ? "yes" : ""} />
                  ) : (
                    <ChevronDown size={13} />
                  )}
                </button>
                {more === n && (
                  <div className="popup">
                    <header>
                      <strong>{n}</strong>
                      <button
                        type="button"
                        aria-label="Close"
                        onClick={() => setMenu(false)}
                      >
                        <X />
                      </button>
                    </header>
                    {n === "Country" && (
                      <>
                        <small>Choose up to 5 countries · {f.c.length}/5</small>
                        <div className="countrySearch">
                          <Search />
                          <input
                            autoFocus
                            type="search"
                            aria-label="Search countries"
                            placeholder="Search countries"
                            value={term}
                            onChange={(e) => setTerm(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                if (
                                  matches.length === 1 &&
                                  f.c.length < 5 &&
                                  !f.c.includes(matches[0][0])
                                ) {
                                  update({ c: [...f.c, matches[0][0]] });
                                  setTerm("");
                                }
                              }
                            }}
                          />
                        </div>
                        <div className="options">
                          {!matches.length && <p>No countries found</p>}
                          {matches.map(([k, v]) => (
                            <label key={k}>
                              <input
                                type="checkbox"
                                checked={f.c.includes(k)}
                                disabled={!f.c.includes(k) && f.c.length === 5}
                                onChange={() => update({ c: toggle(f.c, k) })}
                              />
                              <img
                                width="18"
                                src={"https://flagcdn.com/24x18/" + k + ".png"}
                                alt=""
                              />
                              {v}
                            </label>
                          ))}
                        </div>
                      </>
                    )}
                    {n === "Followers" &&
                      [
                        ["Nano", "1K – 10K", "1000", "9999"],
                        ["Micro", "10K – 100K", "10000", "99999"],
                        ["Mid", "100K – 500K", "100000", "499999"],
                        ["Macro", "500K+", "500000", ""],
                      ].map(([name, range, min, max]) => (
                        <label key={name}>
                          <input
                            type="radio"
                            checked={f.min === min && f.max === max}
                            onChange={() => update({ min, max })}
                          />
                          {name}
                          <small>{range}</small>
                        </label>
                      ))}
                    {(n === "Followers"
                      ? ["min", "max"]
                      : n === "Engagement"
                        ? ["rate"]
                        : n === "Avg. views" ? ["views"] : []
                    ).map((k) => (
                      <label className="field" key={k}>
                        {
                          {
                            min: "Min followers",
                            max: "Max followers",
                            rate: "Minimum rate (%)",
                            days: "Active within (days)",
                            views: "Min average views",
                          }[k]
                        }
                        <input
                          type="number"
                          min="0"
                          step={k === "rate" ? "any" : "1"}
                          placeholder="Any"
                          value={f[k]}
                          onChange={(e) => update({ [k]: e.target.value })}
                        />
                      </label>
                    ))}
                    {n === "Engagement" && <small>Uses saved Influencers List rates first, then Meta estimates.</small>}
                    {n === "Avg. views" && <small>Uses saved Influencers List views first, then Meta video averages.</small>}
                    {n === "Last post" && (
                      <>
                        {["", "7", "14", "30", "60", "90"].map(days => (
                          <label key={days}>
                            <input type="radio" name="lastPost" checked={f.days === days}
                              onChange={() => update({ days })} />
                            {days ? "Last " + days + " days" : "Any time"}
                          </label>
                        ))}
                        <small>Checks up to 30 missing or stale Instagram post dates per search.</small>
                      </>
                    )}
                    {n === "Gender" && (
                      <>
                        {["", "Female", "Male"].map(g => (
                          <label key={g}>
                            <input type="radio" name="gender" checked={f.g === g}
                              onChange={() => update({ g })} />
                            {g || "Any"}
                          </label>
                        ))}
                        <small>Uses the gender saved on each creator.</small>
                      </>
                    )}
                    <button
                      type="button"
                      className="green"
                      onClick={() => setMenu(false)}
                    >
                      Done
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          {(f.c.length > 0 ||
            f.min ||
            f.max ||
            f.rate ||
            f.days ||
            f.views ||
            f.g ||
            f.v ||
            f.e ||
            f.p) && (
            <div className="chips">
              {f.c.map((k) => (
                <button
                  type="button"
                  key={k}
                  onClick={() => update({ c: toggle(f.c, k) })}
                >
                  {countries[k]}
                  <X />
                </button>
              ))}
              {Object.entries(f)
                .filter(([k, v]) => !["c", "q"].includes(k) && v)
                .map(([k, v]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => update({ [k]: zero[k] })}
                  >
                    {{
                      e: "Has email",
                      v: "Verified only",
                      rate: v + "%+ engagement",
                      min: "Min " + followerLabel(v) + " followers",
                      max: "Max " + followerLabel(v) + " followers",
                      days: "Posted in the last " + v + " days",
                      views: v + "+ views",
                    }[k] || v}
                    <X />
                  </button>
                ))}
              <button
                type="button"
                onClick={() => {
                  setFilters(zero);
                  setMenu(false);
                }}
              >
                Clear all
              </button>
            </div>
          )}
        </form>
        {error && (
          <form role="alert" style={{ color: "#b42318" }}>
            {error}
          </form>
        )}
        {home ? (
          <div className="start">
            <header>
              <h2>Suggested searches</h2>
              <small>Choose one to fill in the filters.</small>
            </header>
            <div className="ideas">
              {presets.map(([q, p, k, Icon]) => (
                <button key={q} onClick={() => fill({ ...zero, q, p, c: [k] })}>
                  <span className="ideaicon">
                    <Icon />
                  </span>
                  <ArrowUpRight />
                  <strong>{q} creators</strong>
                  <span>
                    {logo(p)}
                    {countries[k]}
                  </span>
                </button>
              ))}
            </div>
            {recent.length > 0 && (
              <div className="history">
                <header>
                  <h2>Recent searches</h2>
                  <button onClick={() => remember([])}>Clear history</button>
                </header>
                {recent.map((x, i) => (
                  <button key={i} onClick={() => fill(x)}>
                    <History />
                    <span>
                      <strong>{x.q.trim() || "All creators"}</strong>
                      <small>{summary(x)}</small>
                    </span>
                    <ArrowUpRight />
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            {busy ? (
              <div className="discoveryLoading"><ProfileScan {...progress} /></div>
            ) : <header ref={resultHeader} style={{scrollMarginTop: 72}}>
              <h2 className="resultCount" aria-live="polite">
                <span>{rows.length ? [offset + 1, offset + rows.length].map(n => n.toLocaleString("en-US")).join("–") : "0"}</span>
                {" out of "}<span>{total.toLocaleString("en-US")}</span> {total === 1 ? "Creator" : "Creators"}
              </h2>
              <span>
                Sort page by
                <select onChange={(e) => setSort(e.target.value)}>
                  <option value="">Relevance</option>
                  <option value="followers">Followers</option>
                  <option value="engagementRate">Engagement</option>
                  <option value="avgViews">Avg. views</option>
                </select>
              </span>
            </header>}
            {!busy && !error && incomplete && (
              <p role="status">{incomplete === "paused"
                ? "Meta lookups are temporarily unavailable. Last post uses saved dates only. Remove the filter to see creators without verified dates."
                : "Some Instagram post dates are still unverified. Only confirmed matches are shown. Search again later to retry."}</p>
            )}
            {!busy &&
              !error &&
              (!rows.length ? (
                <NoResultsSimple
                  query={applied.q}
                  onEditSearch={() => {
                    window.scrollTo({ top: 0, behavior: "smooth" });
                    document.querySelector(".term input")?.focus();
                  }}
                  onClearFilters={() => {
                    setFilters({ ...zero, q: f.q, p: f.p });
                    setMenu(false);
                  }}
                  hasChanges={JSON.stringify(f) !== JSON.stringify(applied)}
                  onUndo={() => setFilters(applied)}
                />
              ) : (
                <div style={{ overflow: "auto" }}>
                  <table>
                    <thead>
                      <tr>
                        {[
                          "",
                          "Creator",
                          "Platform",
                          "Country",
                          "Followers",
                          "Engagement",
                          "Avg. views",
                          "Email",
                          "Actions",
                        ].map((n) => (
                          <th key={n}>{n}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>{rows.map((c) => card(c))}</tbody>
                  </table>
                </div>
              ))}
            {!busy && pageCount > 1 && (
              <div className="pages" role="navigation" aria-label="Creator results">
                <button disabled={busy || !!refreshing || page === 1} onClick={() => goToPage(page - 1)}>Previous</button>
                <span>Page {page} of {pageCount.toLocaleString("en-US")}</span>
                <button disabled={busy || !!refreshing || page >= pageCount} onClick={() => goToPage(page + 1)}>Next <ArrowRight /></button>
              </div>
            )}
          </>
        )}
        {selected.length > 0 && (
          <aside>
            {selected.length} selected
            <button
              disabled={!canAdd}
              aria-busy={!!saving?.bulk}
              onClick={() => addToList(selected, true)}
            >
              {saving?.bulk ? <><Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> Adding…</> : "Add to list"}
            </button>
            <button disabled={!!saving} onClick={() => setSelected([])}>
              <X />
            </button>
          </aside>
        )}
        {profile && createPortal(
          <Spotlight key={profile.id}
            creator={{...profile,
              country: Object.keys(countries).find(key => countries[key] === profile.countryName) ||
                ({USA:"us", UK:"gb"})[profile.countryName] || profile.country,
              latestPost: profile.lastPostAt && new Date(profile.lastPostAt).toLocaleDateString("en-US", {month:"short", day:"numeric", year:"numeric"}),
            }}
            onClose={() => setProfile(null)}
            onRefresh={profile.platform.toLowerCase() === "instagram" ? c => refresh(c, "meta") : undefined}
            isSaved={saved.includes(profile.id)}
            onAddToList={canAdd ? c => addToList([c.id]) : undefined}
          />, document.body)}
      </main>
    </div>
  );
}

const styles = `
.instroom-discovery main h2.resultCount { font-size: 15px; font-weight: 400; color: #56665f; }
.instroom-discovery .discoveryLoading {
  display: grid; place-items: center; align-content: center; gap: 20px;
  min-height: clamp(220px, 100dvh - 420px, 720px);
  color: #143e30; font-size: 15px; font-weight: 600; text-align: center;
}
.instroom-discovery main .resultCount span { display: inline; font: inherit; font-weight: 600; color: #142c22; }
.instroom-discovery main .pages { display: flex; justify-content: center; align-items: center; gap: 14px; padding: 22px 0; font-size: 13px; }
.instroom-discovery main .pages button:disabled { opacity: .45; cursor: default; }
.instroom-discovery * {
  box-sizing: border-box;
}
.instroom-discovery {
  margin: 0;
  flex: 1; /* fill the dashboard column so the page background reaches the bottom */
  background: #f6f8f7;
  color: #64726b;
  font:
    14px/1.45 system-ui,
    sans-serif;
}
.instroom-discovery nav,
.instroom-discovery button,
.instroom-discovery span,
.instroom-discovery header,
.instroom-discovery footer,
.instroom-discovery .line,
.instroom-discovery aside,
.instroom-discovery strong {
  display: flex;
  align-items: center;
  gap: 8px;
}
.instroom-discovery nav {
  justify-content: center;
  background: white;
  padding: 12px;
  position: sticky;
  top: 0;
  z-index: 3;
  border-bottom: 1px solid #dde5df;
}
.instroom-discovery svg {
  width: 16px;
  height: 16px;
}
.instroom-discovery button,
.instroom-discovery select,
.instroom-discovery input {
  font: 500 13px system-ui;
  background: white;
  border: 1px solid #dfe5e2;
  border-radius: 9px;
  padding: 10px;
  color: #34483f;
  cursor: pointer;
  accent-color: #0f6b3e;
}
.instroom-discovery button {
  justify-content: center;
  white-space: nowrap;
}
.instroom-discovery button:hover {
  border-color: #0f6b3e;
}
.instroom-discovery .green {
  background: #0f6b3e;
  color: white;
  border-color: #0f6b3e;
}
.instroom-discovery main {
  max-width: 1450px;
  padding: 30px 4% 90px;
  margin: auto;
}
.instroom-discovery header {
  justify-content: space-between;
  flex-wrap: wrap;
}
.instroom-discovery h1,
.instroom-discovery h2,
.instroom-discovery strong,
.instroom-discovery .stats {
  color: #182d23;
  letter-spacing: -0.035em;
  margin: 0;
}
.instroom-discovery h2 {
  font-size: 18px;
}
.instroom-discovery form,
.instroom-discovery article,
.instroom-discovery table {
  background: white;
  border-radius: 16px;
  border: 1px solid #e0e6e2;
  box-shadow: 0 2px 6px #12351a04;
  overflow: hidden;
}
.instroom-discovery form {
  padding: 18px;
  margin: 22px 0;
}
.instroom-discovery .line {
  flex-wrap: wrap;
}
.instroom-discovery .line + .line {
  margin-top: 13px;
}
.instroom-discovery .line:first-child > * {
  padding: 14px 18px;
}
.instroom-discovery .keyword {
  flex: 1;
  min-width: 220px;
  cursor: text;
}
.instroom-discovery .grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  margin-top: 16px;
}
.instroom-discovery .m2 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.instroom-discovery .pic,
.instroom-discovery section {
  position: relative;
}
.instroom-discovery .pic {
  display: grid;
  place-items: center;
  color: #30443b;
  font-size: 40px;
  font-weight: 700;
  height: 195px;
  overflow: hidden;
  cursor: pointer;
}
.instroom-discovery .pic .avatarFallback {
  width: 42%;
  height: 42%;
  opacity: 0.65;
}
.instroom-discovery .pic img {
  position: absolute;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 36%;
}
.instroom-discovery section input,
.instroom-discovery section b {
  position: absolute;
  left: 12px;
}
.instroom-discovery section input {
  top: 12px;
}
.instroom-discovery section b {
  bottom: 12px;
}
/* Checkboxes/radios otherwise inherit the 10px padding and border of text inputs above. */
.instroom-discovery input[type="checkbox"],
.instroom-discovery input[type="radio"] {
  appearance: none;
  flex: none;
  width: 16px;
  height: 16px;
  padding: 0;
  margin: 0;
  border: 1.5px solid #c3cfc8;
  border-radius: 4px;
  background: white center / 11px no-repeat;
  cursor: pointer;
}
.instroom-discovery input[type="radio"] {
  border-radius: 50%;
}
.instroom-discovery input[type="checkbox"]:checked,
.instroom-discovery input[type="radio"]:checked {
  background-color: #0f6b3e;
  border-color: #0f6b3e;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.5 6.2 5 8.6l4.6-5' fill='none' stroke='white' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
}
.instroom-discovery input[type="checkbox"]:focus-visible,
.instroom-discovery input[type="radio"]:focus-visible {
  outline: 2px solid #9fcbb1;
  outline-offset: 2px;
}
.instroom-discovery input[type="checkbox"]:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.instroom-discovery b,
.instroom-discovery em {
  padding: 4px 8px;
  border-radius: 6px;
  font: 550 11px system-ui;
  background: #f1f4f2;
  white-space: nowrap;
}
.instroom-discovery .Instagram {
  background: #fff0f6;
  color: #b42972;
}
.instroom-discovery .TikTok {
  background: #191e21;
  color: white;
}
.instroom-discovery .YouTube {
  background: #fff0ed;
  color: #cc2727;
}
.instroom-discovery .body {
  padding: 17px;
}
.instroom-discovery .body header {
  margin-top: 12px;
  font-size: 12px;
}
.instroom-discovery strong {
  font-size: 16px;
}
.instroom-discovery small {
  display: block;
  color: #7c8a82;
  font: 12px system-ui;
  letter-spacing: 0;
  margin-top: 3px;
}
.instroom-discovery .stats {
  display: flex;
  justify-content: space-between;
  font-size: 17px;
  font-weight: 650;
  border-block: 1px solid #edf0ee;
  padding: 14px 0;
  margin: 16px 0;
}
.instroom-discovery .stats div:nth-child(2),
.instroom-discovery td:nth-child(6) {
  color: #0f6b3e;
}
.instroom-discovery footer button {
  flex: 1;
}
.instroom-discovery main:not(.home) {
  max-width: none;
  width: 100%;
  padding-inline: clamp(12px, 1.6vw, 30px);
}
.instroom-discovery table {
  margin-top: 16px;
  border-spacing: 0;
  width: 100%;
  white-space: nowrap;
  font-size: 12px;
}
.instroom-discovery th,
.instroom-discovery td {
  padding: 12px 8px;
  text-align: left;
  border-bottom: 1px solid #edf0ee;
}
.instroom-discovery th {
  background: #eef3ef;
}
.instroom-discovery td .pic {
  width: 38px;
  height: 38px;
  font-size: 12px;
}
.instroom-discovery td strong {
  font-size: 13px;
}
.instroom-discovery td button {
  font-size: 11px;
  padding: 7px;
}
.instroom-discovery aside,
.instroom-discovery .shade {
  position: fixed;
  z-index: 5;
}
.instroom-discovery aside {
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  background: #163d2c;
  color: white;
  padding: 12px;
  border-radius: 12px;
  white-space: nowrap;
}
.instroom-discovery .shade {
  inset: 0;
  background: #14271d66;
}
.instroom-discovery .drawer {
  margin-left: auto;
  width: min(425px, 100%);
  background: white;
  height: 100%;
  padding: 22px;
  overflow: auto;
}
.instroom-discovery .drawer header {
  margin-bottom: 15px;
}
@media (max-width: 1160px) {
  .instroom-discovery .grid {
    grid-template-columns: repeat(3, 1fr);
  }
  .instroom-discovery .m2 {
    grid-template-columns: repeat(2, 1fr);
  }
}
@media (max-width: 880px) {
  .instroom-discovery .grid {
    grid-template-columns: repeat(2, 1fr);
  }
  .instroom-discovery .keyword {
    order: -1;
    flex-basis: 100%;
  }
}
@media (max-width: 660px) {
  .instroom-discovery .grid {
    grid-template-columns: 1fr;
  }
  .instroom-discovery nav {
    gap: 3px;
    padding: 8px 2px;
  }
  .instroom-discovery nav button {
    font-size: 11px;
    padding: 9px 5px;
  }
  .instroom-discovery nav svg {
    display: none;
  }
  .instroom-discovery h1 {
    font-size: 23px;
  }
  .instroom-discovery form {
    padding: 10px;
  }
  .instroom-discovery .line:first-child > * {
    padding: 11px;
  }
  .instroom-discovery .pic {
    height: 245px;
  }
}
.instroom-discovery .finder {
  overflow: visible;
  padding: 16px 18px 13px;
  position: relative;
  box-shadow: 0 3px 12px #18342706;
}
.instroom-discovery .searchrow,
.instroom-discovery .searchrow .term,
.instroom-discovery .tools,
.instroom-discovery .tools small,
.instroom-discovery .chips,
.instroom-discovery .popup label {
  display: flex;
  align-items: center;
  gap: 10px;
}
.instroom-discovery .searchrow {
  background: #f8faf9;
  border: 1px solid #dce4df;
  border-radius: 12px;
  padding: 5px 6px 5px 16px;
  gap: 17px;
}
.instroom-discovery .searchrow:focus-within {
  border-color: #599778;
  box-shadow: 0 0 0 3px #eaf6ef;
}
.instroom-discovery .platform {
  color: #0f6b3e;
  position: relative;
}
.instroom-discovery .platform select,
.instroom-discovery .term input {
  background: none;
  border: 0;
  outline: none;
  padding: 6px 0;
  font-size: 14px;
}
.instroom-discovery .platform select {
  appearance: none;
  padding-right: 22px;
}
.instroom-discovery .platform svg:last-child {
  position: absolute;
  right: 0;
  pointer-events: none;
  width: 14px;
}
.instroom-discovery .keywords {
  position: absolute; z-index: 30; top: calc(100% + 10px); left: 0;
  width: 100%; min-width: min(260px, 80vw); background: white;
  border: 1px solid #dce4df; border-radius: 12px; padding: 5px;
  box-shadow: 0 8px 24px #163b251a;
}
.instroom-discovery .keywords [role=option] {
  display: flex; align-items: center; gap: 10px; padding: 11px;
  border-radius: 8px; color: #16332b; cursor: pointer; overflow-wrap: anywhere;
}
.instroom-discovery .keywords small { margin-left: auto; color: #62786b; }
.instroom-discovery .keywords [role=option]:hover,
.instroom-discovery .keywords [aria-selected=true] { background: #eaf6ef; color: #0f6b3e; }
.instroom-discovery .term {
  position: relative;
  flex: 1;
  min-width: 0;
  border-left: 1px solid #dce4df;
  padding-left: 17px;
  color: #88978e;
}
.instroom-discovery .term input {
  width: 100%;
  min-width: 0;
  font-weight: 400;
  cursor: text;
}
.instroom-discovery .searchrow button {
  padding: 12px 23px;
  gap: 14px;
}
.instroom-discovery .tools,
.instroom-discovery .chips {
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
.instroom-discovery .tools > small {
  margin-left: auto;
  gap: 5px;
}
.instroom-discovery .anchor > button {
  border-radius: 24px;
  padding: 8px 13px;
  font-size: 12px;
  gap: 7px;
}
.instroom-discovery .anchor > button svg {
  width: 15px;
  color: #63786d;
}
.instroom-discovery .anchor > button svg:last-child {
  width: 13px;
}
.instroom-discovery .anchor > button.picked,
.instroom-discovery .chips button {
  background: #eaf6ef;
  color: #0f6b3e;
  border-color: #c8e5d5;
}
.instroom-discovery .anchor i {
  background: #ccd5cf;
  border-radius: 12px;
  width: 25px;
  padding: 2px;
}
.instroom-discovery .anchor i:before {
  content: "";
  display: block;
  background: white;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}
.instroom-discovery .anchor i.yes {
  background: #0f6b3e;
}
.instroom-discovery .yes:before {
  margin-left: auto;
}
.instroom-discovery .anchor {
  position: relative;
}
.instroom-discovery .popup {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  width: 270px;
  background: white;
  z-index: 2;
  box-shadow: 0 12px 40px #0c392323;
  border: 1px solid #dce6e0;
  border-radius: 14px;
  padding: 15px;
  color: #34483f;
  font-size: 13px;
  max-height: 65vh;
  overflow: auto;
}
.instroom-discovery .popup header button {
  padding: 4px;
  border: none;
}
.instroom-discovery .popup label {
  margin: 10px 0;
  cursor: pointer;
}
.instroom-discovery .popup label small {
  margin-left: auto;
}
.instroom-discovery .popup .field {
  justify-content: space-between;
}
.instroom-discovery .field input {
  width: 96px;
  padding: 8px;
  cursor: text;
}
.instroom-discovery .popup .green {
  width: 100%;
  margin-top: 6px;
}
.instroom-discovery .chips {
  border-top: 1px solid #edf1ef;
  padding-top: 12px;
}
.instroom-discovery .chips button {
  border: 0;
  border-radius: 7px;
  font-size: 12px;
  padding: 5px 9px;
}
.instroom-discovery .chips svg {
  width: 13px;
}
.instroom-discovery .chips button:last-child {
  background: white;
  color: #68776f;
}
@media (max-width: 1000px) {
  .instroom-discovery .anchor {
    position: static;
  }
  .instroom-discovery .tools {
    position: relative;
  }
  .instroom-discovery .popup {
    max-width: 100%;
  }
  .instroom-discovery .anchor:nth-child(n + 3) .popup {
    left: auto;
    right: 0;
  }
}
@media (max-width: 650px) {
  .instroom-discovery .finder {
    padding: 11px;
  }
  .instroom-discovery .searchrow {
    flex-wrap: wrap;
    padding: 8px;
    gap: 7px;
  }
  .instroom-discovery .term {
    order: -1;
    flex-basis: 100%;
    border: 0;
    padding: 0 4px;
  }
  .instroom-discovery .term input {
    font-size: 12px;
  }
  .instroom-discovery .searchrow button {
    margin-left: auto;
    padding: 10px;
  }
  .instroom-discovery .platform select {
    font-size: 12px;
  }
  .instroom-discovery .tools > small {
    margin-left: 0;
  }
  .instroom-discovery .anchor > button {
    padding: 7px 9px;
  }
}
.instroom-discovery .logo {
  display: inline-grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  flex: none;
  vertical-align: middle;
}
.instroom-discovery .logo svg {
  height: 20px;
  width: 20px;
}
.instroom-discovery .logo.instagram {
  background: radial-gradient(
    circle at 25% 105%,
    #ffd64c 4%,
    #ff4935 33%,
    #dd2186 59%,
    #733cda 89%
  );
}
.instroom-discovery .logo.tiktok {
  background: #101014;
}
.instroom-discovery .logo.youtube {
  background: white;
}
.instroom-discovery .logo.youtube svg {
  width: 23px;
  height: 23px;
}
.instroom-discovery td:has(> .logo),
.instroom-discovery th:nth-child(3),
.instroom-discovery th:last-child {
  text-align: center;
}
.instroom-discovery td:last-child footer {
  justify-content: center;
}
.instroom-discovery section > .logo {
  position: absolute;
  bottom: 12px;
  left: 12px;
  box-shadow: 0 0 0 2px white;
}
.instroom-discovery .network {
  position: relative;
}
.instroom-discovery .network > button {
  border: 0;
  background: none;
  padding: 6px 0;
  font-size: 14px;
}
.instroom-discovery .network .popup {
  width: 205px;
  padding: 6px;
  left: -10px;
  max-width: none;
  max-height: none;
}
.instroom-discovery .network .popup button {
  width: 100%;
  justify-content: flex-start;
  border: none;
  gap: 10px;
  min-height: 44px;
}
.instroom-discovery .network .popup button:hover,
.instroom-discovery .network .popup button[aria-pressed="true"] {
  background: #edf7f1;
  color: #0f6b3e;
}
.instroom-discovery .network .popup button > svg:last-child {
  margin-left: auto;
}
.instroom-discovery .countrySearch {
  display: flex;
  align-items: center;
  border: 1px solid #dce4df;
  border-radius: 8px;
  padding: 0 9px;
  margin-top: 12px;
  gap: 6px;
}
.instroom-discovery .countrySearch:focus-within {
  border-color: #0f6b3e;
}
.instroom-discovery .countrySearch input {
  width: 100%;
  outline: none;
  padding: 10px 0;
  border: none;
  cursor: text;
}
.instroom-discovery .options {
  max-height: min(31vh, 286px);
  overflow: auto;
}
@media (max-width: 650px) {
  .instroom-discovery .network > button {
    font-size: 12px;
  }
}
.instroom-discovery:has(.home) {
  background:
    radial-gradient(ellipse 62% 440px at 50% 28%, #e3f4e9 0%, transparent 88%),
    #fafbfa;
}
.instroom-discovery .home {
  max-width: 1240px;
  min-height: 100vh;
}
.instroom-discovery .top > span {
  background: #ffffffdb;
  border: 1px solid #dfe8e2;
  border-radius: 24px;
  padding: 8px 13px;
  font-size: 12px;
  color: #456253;
}
.instroom-discovery .top > span svg {
  color: #0f6b3e;
}
.instroom-discovery .home h1 {
  font-size: 21px;
}
.instroom-discovery .intro {
  text-align: center;
  margin: clamp(34px, 8vh, 100px) auto 28px;
}
.instroom-discovery .intro h2 {
  font-size: clamp(30px, 3.7vw, 48px);
  font-weight: 800;
  letter-spacing: -0.052em;
  line-height: 1.15;
}
.instroom-discovery .intro p {
  margin: 13px auto 0;
  color: #60736a;
  font-size: 15px;
}
.instroom-discovery .marks {
  display: flex;
  justify-content: center;
  align-items: center;
  margin-bottom: 22px;
}
.instroom-discovery .marks > div {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 16px;
  background: white;
  border: 1px solid #e5ede7;
  box-shadow: 0 4px 12px #16432b0d;
  transform: rotate(-14deg) translateY(5px);
}
.instroom-discovery .marks > div:nth-child(2) {
  transform: translateY(-4px) scale(1.12);
  z-index: 1;
  margin: 0 -2px;
}
.instroom-discovery .marks > div:last-child {
  transform: rotate(14deg) translateY(5px);
}
.instroom-discovery .marks .logo {
  scale: 1.2;
}
.instroom-discovery .home .finder,
.instroom-discovery .start {
  max-width: 972px;
  margin-inline: auto;
}
.instroom-discovery .home .finder {
  box-shadow:
    0 12px 32px #2249310b,
    0 2px 5px #23412e06;
  border-radius: 19px;
  padding: 19px;
}
.instroom-discovery .home .searchrow {
  background: #fff;
  border: none;
  padding: 0 0 15px;
  border-bottom: 1px solid #e7eee9;
  border-radius: 0;
}
.instroom-discovery .home .searchrow:focus-within {
  box-shadow: none;
  border-color: #9fcbb1;
}
.instroom-discovery .home .term input {
  font-size: 16px;
}
.instroom-discovery .home .tools {
  margin-top: 15px;
}
.instroom-discovery .start {
  margin-top: 38px;
}
.instroom-discovery .start h2 {
  font-size: 17px;
}
.instroom-discovery .ideas {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 14px;
  margin: 14px 0 32px;
}
.instroom-discovery .ideas button {
  display: block;
  position: relative;
  text-align: left;
  padding: 18px;
  background: white;
  border-radius: 15px;
  transition: 0.18s;
}
.instroom-discovery .ideas button:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 16px #173e2609;
}
.instroom-discovery .ideas button > svg,
.instroom-discovery .history button > svg:last-child {
  position: absolute;
  top: 18px;
  right: 16px;
  color: #88968e;
}
.instroom-discovery .ideaicon {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: #fff0ec;
  color: #b55d48;
  justify-content: center;
  margin-bottom: 18px;
}
.instroom-discovery .ideaicon svg {
  width: 21px;
  height: 21px;
}
.instroom-discovery .ideas button:nth-child(2) .ideaicon {
  background: #e2f4ea;
  color: #11734a;
}
.instroom-discovery .ideas button:nth-child(3) .ideaicon {
  background: #efebff;
  color: #775aba;
}
.instroom-discovery .ideas button:nth-child(4) .ideaicon {
  background: #fff3d9;
  color: #9d6909;
}
.instroom-discovery .ideas strong {
  font-size: 15px;
  margin-bottom: 6px;
}
.instroom-discovery .ideas button > span:last-child {
  font-size: 12px;
  color: #63736b;
  font-weight: 400;
}
.instroom-discovery .ideas .logo {
  width: 16px;
  height: 16px;
  border-radius: 5px;
}
.instroom-discovery .ideas .logo svg {
  width: 14px;
  height: 14px;
}
.instroom-discovery .history > button {
  position: relative;
  justify-content: flex-start;
  width: 100%;
  border: 0;
  border-bottom: 1px solid #e5ece7;
  background: none;
  padding: 14px 4px;
  white-space: normal;
  text-align: left;
  gap: 14px;
}
.instroom-discovery .history > button:hover {
  background: #eef7f0;
}
.instroom-discovery .history > button span {
  display: block;
  padding-right: 26px;
}
.instroom-discovery .history strong {
  font-size: 14px;
}
.instroom-discovery .history header button,
.instroom-discovery .back {
  border: 0;
  background: none;
  color: #0f6b3e;
  padding: 5px 0;
  font-size: 12px;
}
@media (max-width: 850px) {
  .instroom-discovery .ideas {
    grid-template-columns: repeat(2, 1fr);
  }
}
@media (max-width: 600px) {
  .instroom-discovery .home .finder {
    padding: 13px;
  }
  .instroom-discovery .home .term input {
    font-size: 13px;
  }
  .instroom-discovery .intro {
    margin: 36px auto 20px;
  }
  .instroom-discovery .intro p {
    font-size: 13px;
  }
  .instroom-discovery .ideas {
    gap: 8px;
  }
  .instroom-discovery .ideas button {
    padding: 12px;
  }
  .instroom-discovery .ideas strong {
    font-size: 13px;
  }
  .instroom-discovery .home .tools {
    gap: 5px;
  }
  .instroom-discovery .start {
    margin-top: 24px;
  }
  .instroom-discovery .start header {
    gap: 0;
  }
  .instroom-discovery .home h1 {
    font-size: 18px;
  }
  .instroom-discovery .top > span {
    font-size: 11px;
    padding: 6px 9px;
  }
}
`;
