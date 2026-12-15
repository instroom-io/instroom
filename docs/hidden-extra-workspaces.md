# Extra workspaces: paused (INS-056)

Paused on 15 Dec 2026. The website is the source of truth for plans: Basic 1, Solo 1, Team 3 workspaces. Extra workspaces can't be sold to Shopify-billed merchants without Shopify billing for them, so for now no one can buy extras. Bring them back once they can be sold through both Lemon Squeezy and Shopify.

## What was changed

Code changes are marked with an `INS-056` comment.

| Where | Change |
|---|---|
| `app/api/subscription/buy-extra-brands/route.ts` | `EXTRA_WORKSPACES_ENABLED = false`; the route refuses purchases |
| `lib/pricing-plans.tsx`, `app/landing-nav/pricing/page.tsx` | Team: "(add more anytime)" removed (old text in the comment) |
| `components/landing-page.tsx` | FAQ "What if I outgrow my plan?": "$19/month each" line replaced |
| Database, `SubscriptionPlan` (team) | `max_brands` 10 → 3 |

The purchase window in the workspace switcher (`components/brand-selector.tsx`) is unchanged. It only opens when the plan's `max_brands` is above what's included, so with Team at 3/3 it no longer appears.

## Putting it back

1. Set `EXTRA_WORKSPACES_ENABLED = true` in the buy-extra-brands route.
2. Raise Team's `max_brands` in the database (it was 10; `price_per_extra_brand` is still set).
3. Restore "(add more anytime)" in both pricing files, and the FAQ line in `landing-page.tsx`.
4. For Shopify-billed accounts, the route still refuses (`shopifyBillingBlock`). Selling extras to them needs a Shopify charge first.
