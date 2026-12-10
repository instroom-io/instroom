"use client"

import { useEffect, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { Button } from "@/components/ui/button"
import {
  type AccessKey,
  type AccessOverrides,
  CAPABILITY_LABELS,
  PAGE_LABELS,
  hasAccess,
  roleDefaultAccess,
} from "@/lib/role-capabilities"

export type AccessMember = {
  id: string
  name: string | null
  email: string
  role: string
  permissions?: AccessOverrides | null
}

export function ManageAccessDialog({
  brandId,
  member,
  onClose,
  onSaved,
}: {
  brandId: string
  member: AccessMember | null
  onClose: () => void
  onSaved: (userId: string, permissions: AccessOverrides) => void
}) {
  const [draft, setDraft] = useState<AccessOverrides>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    setDraft({ ...(member?.permissions ?? {}) })
    setError("")
  }, [member])

  if (!member) return null

  const toggle = (key: AccessKey, value: boolean) => {
    setDraft((prev) => {
      const next = { ...prev }
      // Back to the role default = follow the role.
      if (value === roleDefaultAccess(member.role, key)) delete next[key]
      else next[key] = value
      return next
    })
  }

  const save = async () => {
    try {
      setSaving(true)
      setError("")
      const res = await fetch(`/api/brand/${brandId}/collaborators/${member.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ permissions: Object.keys(draft).length ? draft : null }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || "Failed to save access")
        return
      }
      onSaved(member.id, data.member.permissions ?? {})
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save access")
    } finally {
      setSaving(false)
    }
  }

  const row = (key: AccessKey, label: string, description?: string) => {
    const custom = key in draft
    return (
      <div key={key} className="flex items-center justify-between gap-3 py-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-foreground">
            {label}
            {custom && <span className="ml-1.5 text-[10px] font-semibold text-amber-600">Custom</span>}
          </p>
          {description && <p className="text-[11px] text-muted-foreground">{description}</p>}
        </div>
        <Switch checked={hasAccess(member.role, key, draft)} onCheckedChange={(v) => toggle(key, v)} />
      </div>
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Manage access</DialogTitle>
          <DialogDescription>
            {member.name || member.email} · <span className="capitalize">{member.role}</span>. Switches start from the
            role&apos;s defaults.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-y-auto pr-1">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Permissions</p>
          <div className="divide-y">{CAPABILITY_LABELS.map((c) => row(c.key, c.label, c.description))}</div>

          <p className="mb-1 mt-4 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Pages</p>
          <div className="divide-y">{PAGE_LABELS.map((p) => row(`page.${p.key}`, p.label))}</div>
        </div>

        {error && <p className="text-xs text-red-600">{error}</p>}

        <DialogFooter className="flex items-center justify-between gap-2 sm:justify-between">
          <button
            type="button"
            onClick={() => setDraft({})}
            disabled={Object.keys(draft).length === 0}
            className="text-xs text-muted-foreground underline-offset-2 hover:underline disabled:opacity-40"
          >
            Reset to role defaults
          </button>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button size="sm" onClick={save} disabled={saving} className="bg-[#15803d] text-white hover:bg-[#166534]">
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
