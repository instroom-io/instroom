// /api/extension/me — called by the Chrome extension with its bearer token.
//
//   GET     who is connected, and the workspaces they can work in (owner or
//           BrandMember), with their role in each. This feeds the extension's
//           workspace picker; every later write re-checks access server-side,
//           so this list is a convenience, not the permission check.
//   DELETE  the extension's own "Disconnect" — revokes the calling token.

import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getExtensionUser, extensionUnauthorized, isPaidSubscription, planAllowsSaving } from "@/lib/extension-auth"
import { parseAccessOverrides, roleHasCapability } from "@/lib/role-capabilities"
import { isDatabaseCapacityError, databaseCapacityResponse } from "@/lib/db-capacity"

export async function GET(req: NextRequest) {
  try {
    const user = await getExtensionUser(req)
    if (!user) return extensionUnauthorized()

    const brands = await prisma.brand.findMany({
      where: {
        OR: [{ owner_id: user.id }, { members: { some: { user_id: user.id } } }],
      },
      select: {
        id: true,
        name: true,
        slug: true,
        logo_url: true,
        owner_id: true,
        is_active: true,
        members: { where: { user_id: user.id }, select: { role: true, permissions: true } },
      },
      orderBy: { created_at: "desc" },
    })

    // Entitlements belong to the workspace owner's plan — one batched read for
    // every owner instead of one per workspace.
    const ownerIds = [...new Set(brands.map((b) => b.owner_id))]
    const subscriptions = ownerIds.length
      ? await prisma.userSubscription.findMany({
          where: { user_id: { in: ownerIds } },
          select: {
            user_id: true,
            status: true,
            current_period_end: true,
            ended_at: true,
            plan: { select: { name: true, display_name: true } },
          },
        })
      : []
    const subByOwner = new Map(subscriptions.map((s) => [s.user_id, s]))

    const workspaces = brands
      .map((b) => {
        const isOwner = b.owner_id === user.id
        const role = isOwner ? "owner" : b.members[0]?.role ?? null
        const sub = subByOwner.get(b.owner_id) ?? null
        const roleAllows = roleHasCapability(role, "manageInfluencers", parseAccessOverrides(b.members[0]?.permissions))
        const paid = isPaidSubscription(sub)
        const canSave = planAllowsSaving(sub)
        return {
          id: b.id,
          name: b.name,
          slug: b.slug,
          logo_url: b.logo_url,
          role,
          is_owner: isOwner,
          is_active: b.is_active,
          plan: sub?.plan.display_name ?? null,
          is_paid: paid,
          // Role/permission alone (kept for older extension builds).
          can_add_influencers: roleAllows,
          // What the extension's "Add to list" checks. The server re-checks on
          // every add, so this is display only.
          can_add_from_extension: roleAllows && canSave && (isOwner || b.is_active),
          blocked_reason: !roleAllows
            ? "no_permission"
            : !canSave
              ? "upgrade_required"
              : !isOwner && !b.is_active
                ? "workspace_inactive"
                : null,
        }
      })
      // A member cannot use an inactive workspace (same rule as the app);
      // the owner still sees theirs so the extension can say "renew".
      .filter((w) => w.is_owner || w.is_active)

    return NextResponse.json(
      {
        user: { id: user.id, email: user.email, name: user.name, image: user.image },
        workspaces,
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("GET /api/extension/me:", message)
    if (isDatabaseCapacityError(message)) return databaseCapacityResponse()
    return NextResponse.json({ error: "Couldn't load your workspaces." }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await getExtensionUser(req)
    if (!user) return extensionUnauthorized()

    await prisma.extensionToken.update({
      where: { id: user.tokenId },
      data: { revoked_at: new Date() },
    })
    return NextResponse.json({ revoked: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("DELETE /api/extension/me:", message)
    if (isDatabaseCapacityError(message)) return databaseCapacityResponse()
    return NextResponse.json({ error: "Couldn't disconnect." }, { status: 500 })
  }
}
