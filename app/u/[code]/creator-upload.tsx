"use client"

import { useState } from "react"
import { FileUploader } from "@/components/content-upload/file-uploader"

export function CreatorUpload({ code, alreadyReceived }: { code: string; alreadyReceived: number }) {
  const [count, setCount] = useState(alreadyReceived)
  const base = `/api/u/${encodeURIComponent(code)}`
  return (
    <>
      {count > 0 && (
        <p className="mb-3 rounded-lg bg-green-50 border border-green-200 px-3 py-2 text-xs text-green-800">
          {count} file{count === 1 ? "" : "s"} received so far. You can add more.
        </p>
      )}
      <FileUploader
        startUrl={`${base}/start`}
        complete={async (fileId) => {
          const r = await fetch(`${base}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fileId }),
          })
          if (!r.ok) {
            const j = await r.json().catch(() => ({}))
            throw new Error(j.error || "The file arrived but couldn't be recorded.")
          }
        }}
        onUploaded={() => setCount((c) => c + 1)}
      />
    </>
  )
}
