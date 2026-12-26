// INS-130: after paying, someone who owns no workspace goes to setup, once.

export interface SetupBrand {
  id: string
  name: string
  isOwner: boolean
  subscriptionActive?: boolean
}

/** Billing opened straight after paying: back from checkout, or an existing payment was linked. */
export function isPaidReturn(search: string): boolean {
  const q = new URLSearchParams(search)
  return q.get("checkout") === "success" || !!q.get("linked")
}

/** Where "Not now" goes: a workspace they were invited to, one with an active plan first. */
export function sharedWorkspace<T extends SetupBrand>(brands: T[]): T | null {
  const shared = brands.filter((b) => !b.isOwner)
  return shared.find((b) => b.subscriptionActive) ?? shared[0] ?? null
}

/** True the first time per payment, so Back or a refresh doesn't redirect again. */
export function claimPaidSetup(search: string): boolean {
  const q = new URLSearchParams(search)
  const key = `instroom:paid-setup:${q.get("checkout_id") ?? q.get("linked") ?? "checkout"}`
  try {
    if (window.sessionStorage.getItem(key)) return false
    window.sessionStorage.setItem(key, "1")
  } catch {
    /* storage disabled: still show it */
  }
  return true
}
