"use client"

// Pick or drop files, upload each straight to Google Drive, then confirm it.
// Used by the creator's upload page (/u/<code>) and the team's Post tab.

import { useRef, useState } from "react"
import { IconCloudUpload, IconCheck, IconAlertTriangle, IconLoader2 } from "@tabler/icons-react"
import { formatBytes, MAX_UPLOAD_BYTES } from "@/lib/content-received"
import { uploadToSession, UploadError } from "@/lib/drive-browser-upload"

type Job = { key: string; name: string; size: number; progress: number; state: "waiting" | "uploading" | "done" | "error"; error?: string }

export function FileUploader({
  startUrl,
  complete,
  onUploaded,
  compact = false,
}: {
  /** POST { name, size, mimeType } → { sessionUrl } */
  startUrl: string
  /** Record a finished file; throw with a message on failure. */
  complete: (fileId: string) => Promise<void>
  onUploaded?: () => void
  compact?: boolean
}) {
  const [jobs, setJobs] = useState<Job[]>([])
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const queue = useRef<{ key: string; file: File }[]>([])

  const patch = (key: string, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.key === key ? { ...j, ...p } : j)))

  async function runOne(key: string, file: File) {
    patch(key, { state: "uploading", progress: 0 })
    try {
      const r = await fetch(startUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, size: file.size, mimeType: file.type || "application/octet-stream" }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.sessionUrl) throw new UploadError(j.error || "Couldn't start the upload.")
      const fileId = await uploadToSession(file, j.sessionUrl, (f) => patch(key, { progress: f }))
      await complete(fileId)
      patch(key, { state: "done", progress: 1 })
      onUploaded?.()
    } catch (err) {
      patch(key, { state: "error", error: err instanceof Error ? err.message : "Upload failed" })
    }
  }

  async function drain() {
    if (busy.current) return
    busy.current = true
    // One file at a time: phones and hotel Wi-Fi do better than with parallel uploads.
    while (queue.current.length) {
      const next = queue.current.shift()!
      await runOne(next.key, next.file)
    }
    busy.current = false
  }

  function add(files: FileList | null) {
    if (!files?.length) return
    const added: Job[] = []
    for (const file of Array.from(files)) {
      const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`
      if (file.size > MAX_UPLOAD_BYTES) {
        added.push({ key, name: file.name, size: file.size, progress: 0, state: "error", error: "Files can be up to 10 GB each." })
        continue
      }
      added.push({ key, name: file.name, size: file.size, progress: 0, state: "waiting" })
      queue.current.push({ key, file })
    }
    setJobs((js) => [...added, ...js])
    void drain()
  }

  const uploading = jobs.some((j) => j.state === "uploading" || j.state === "waiting")

  return (
    <div>
      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); add(e.dataTransfer.files) }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") inputRef.current?.click() }}
        className={`cursor-pointer rounded-xl border-2 border-dashed text-center transition ${compact ? "px-3 py-3" : "px-6 py-10"} ${dragging ? "border-[#1FAE5B] bg-[#1FAE5B]/5" : "border-gray-300 bg-white hover:border-[#1FAE5B]/60"}`}
      >
        <IconCloudUpload size={compact ? 18 : 32} className="mx-auto text-[#0F6B3E]" />
        <p className={`${compact ? "text-xs mt-1" : "text-sm mt-2"} font-semibold text-gray-800`}>
          {compact ? "Upload files" : "Drop your videos and photos here, or tap to choose"}
        </p>
        {!compact && <p className="text-xs text-gray-500 mt-1">Up to 10 GB per file. Keep this page open until every file shows a tick.</p>}
        <input ref={inputRef} type="file" multiple className="hidden" onChange={(e) => { add(e.target.files); e.target.value = "" }} />
      </div>

      {jobs.length > 0 && (
        <ul className={`${compact ? "mt-2" : "mt-4"} space-y-2`}>
          {jobs.map((j) => (
            <li key={j.key} className="rounded-lg border border-gray-200 bg-white px-3 py-2">
              <div className="flex items-center gap-2">
                {j.state === "done" ? <IconCheck size={14} className="text-green-600 shrink-0" />
                  : j.state === "error" ? <IconAlertTriangle size={14} className="text-red-600 shrink-0" />
                  : <IconLoader2 size={14} className="text-gray-400 animate-spin shrink-0" />}
                <span className="text-xs text-gray-800 truncate flex-1">{j.name}</span>
                <span className="text-[11px] text-gray-500 shrink-0">
                  {j.state === "uploading" ? `${Math.round(j.progress * 100)}%` : j.state === "waiting" ? "Waiting" : formatBytes(j.size)}
                </span>
              </div>
              {(j.state === "uploading" || j.state === "waiting") && (
                <div className="mt-1.5 h-1.5 rounded-full bg-gray-100 overflow-hidden">
                  <div className="h-full bg-[#1FAE5B] transition-all" style={{ width: `${Math.round(j.progress * 100)}%` }} />
                </div>
              )}
              {j.state === "error" && <p className="text-[11px] text-red-600 mt-1">{j.error}</p>}
            </li>
          ))}
        </ul>
      )}
      {uploading && !compact && <p className="text-[11px] text-amber-700 mt-3 text-center">Uploading… please don&apos;t close this page.</p>}
    </div>
  )
}
