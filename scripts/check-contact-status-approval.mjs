// Run: node scripts/check-contact-status-approval.mjs
import assert from "node:assert/strict"
import { contactStatusNeedsApproval as needs } from "../lib/role-capabilities.ts"

for (const gated of ["not_interested", "for_order_creation"]) {
  assert.equal(needs(gated, "contacted"), true, `into ${gated}`)
  assert.equal(needs("contacted", gated), true, `out of ${gated}`)
  assert.equal(needs(gated, null), true, `new row into ${gated}`)
  assert.equal(needs(gated, gated), false, `unchanged ${gated}: rows are saved whole`)
}
assert.equal(needs("contacted", "not_contacted"), false)
assert.equal(needs("not_contacted", null), false)
console.log("ok")
