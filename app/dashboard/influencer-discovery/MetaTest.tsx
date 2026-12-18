"use client"

import { useState, type ReactNode } from "react"

type Creator = { username: string, biography?: string, country?: string }
type Stats = { followers: number | null, reach: number | null }

export default function MetaTest({ children }: { children: ReactNode }) {
  const [active, toggle] = useState(false)
  const [rows, setRows] = useState<Creator[] | null>(null)
  const [selected, select] = useState<Creator>()
  const [stats, setStats] = useState<Stats>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function run(body: object, creator?: Creator) {
    setBusy(true)
    setError("")
    select(creator)
    setStats(undefined)
    if (!creator) setRows(null)
    try {
      const res = await fetch("/api/discovery/meta-test", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) setError(data.error || "Search unavailable.")
      else if (creator) setStats(data)
      else setRows(data.creators)
    } catch {
      setError("Could not connect. Please try again.")
    } finally { setBusy(false) }
  }
  const button = "rounded-lg bg-emerald-800 px-4 py-2 text-white disabled:opacity-50"
  return <>
    <button className="m-4 underline" onClick={() => toggle(!active)}>
      {active ? "Back to directory" : "Search Instagram Creator Marketplace"}
    </button>
    {!active ? children : <section className="mx-auto max-w-5xl space-y-5 p-6">
      <h1 className="text-2xl font-semibold">Instagram Creator Marketplace</h1>
      <p>Armful Media · Meta test access</p>
      <form className="flex flex-wrap gap-3" onSubmit={event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        void run({ query: form.get("query"), country: form.get("country") })
      }}>
        <input className="grow rounded-lg border p-2" name="query" aria-label="Keyword" required maxLength={100} placeholder="Search for fitness, travel or food" />
        <select className="rounded-lg border p-2" name="country" aria-label="Creator country">
          <option value="">All countries</option><option value="NL">Netherlands</option>
          <option value="US">United States</option><option value="PH">Philippines</option>
        </select>
        <button className={button} disabled={busy}>Search</button>
      </form>
      {busy && <p role="status">Loading from Meta…</p>}
      {error && <p role="alert">{error}</p>}
      {selected && <article className="space-y-3 rounded-xl border p-5">
        <h2 className="text-xl font-medium">@{selected.username}</h2>
        <p>{selected.biography}</p>
        {stats && <p>Followers · {stats.followers?.toLocaleString() ?? "Unavailable"} ｜ Reach (last 14 days) · {stats.reach?.toLocaleString() ?? "Unavailable"}</p>}
      </article>}
      {rows?.length === 0 && <p>No creators matched. Try a broader search.</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {rows?.map(row => <button key={row.username} disabled={busy} className="rounded-xl border p-5 text-left hover:border-emerald-600"
          onClick={() => void run({ username: row.username }, row)}>
          <strong>@{row.username}</strong> {row.country}
          <p className="my-3 line-clamp-3">{row.biography}</p>
          <span className="text-emerald-700">View insights →</span>
        </button>)}
      </div>
    </section>}
  </>
}
