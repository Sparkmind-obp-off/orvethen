import type { Ctx } from '../lib/context'
import { nowIso } from '../lib/context'
import { AppError } from '../lib/errors'
import { appendAudit } from './audit'

export const PERMISSIONS = [
  'venture:read',
  'task:read',
  'task:create',
  'task:execute',
  'workforce:read',
  'workforce:assign',
  'approval:request',
  'audit:read',
  'aggregate:read',
] as const
export type Permission = (typeof PERMISSIONS)[number]

export interface VentureRow {
  id: string
  organization_id: string
  slug: string
  name: string
  status: 'active' | 'paused' | 'archived'
  data_classification: 'internal' | 'confidential' | 'restricted'
  is_demo: number
  created_at: string
}

interface GrantRow {
  permissions: string
  expires_at: string | null
  revoked_at: string | null
}

/** Permissions the principal currently holds on a venture via active, unexpired, unrevoked grants. */
async function grantedPermissions(ctx: Ctx, ventureId: string): Promise<Set<string>> {
  const { results } = await ctx.db
    .prepare(
      `SELECT permissions, expires_at, revoked_at FROM venture_grants
       WHERE organization_id = ? AND principal_id = ? AND venture_id = ?`,
    )
    .bind(ctx.orgId, ctx.principalId, ventureId)
    .all<GrantRow>()
  const now = nowIso(ctx)
  const out = new Set<string>()
  for (const g of results) {
    if (g.revoked_at) continue
    if (g.expires_at && g.expires_at <= now) continue
    try {
      for (const p of JSON.parse(g.permissions) as string[]) out.add(p)
    } catch {
      // malformed permissions row grants nothing (fail closed)
    }
  }
  return out
}

/**
 * Server-side venture authorization. The venture id is DATA to be checked, never trusted.
 * - Missing id: validation_failed (deny by default).
 * - Venture not in caller's organization or nonexistent: not_found (no existence leak).
 * - Human founder: full access within own organization.
 * - Everyone else: needs an explicit, active grant containing the permission.
 */
export async function authorizeVenture(
  ctx: Ctx,
  ventureId: string | null | undefined,
  permission: Permission,
): Promise<VentureRow> {
  if (!ventureId || typeof ventureId !== 'string') {
    throw new AppError('validation_failed', 'Venture context is required')
  }
  const venture = await ctx.db
    .prepare('SELECT * FROM ventures WHERE id = ? AND organization_id = ?')
    .bind(ventureId, ctx.orgId)
    .first<VentureRow>()
  if (!venture) throw new AppError('not_found', 'Venture not found')

  const isFounder = ctx.orgRole === 'founder' && ctx.actorType === 'human'
  if (!isFounder) {
    const perms = await grantedPermissions(ctx, venture.id)
    if (!perms.has(permission)) {
      await appendAudit(ctx, {
        ventureId: venture.id,
        action: `access.${permission}`,
        targetType: 'venture',
        targetId: venture.id,
        decision: 'deny',
      })
      throw new AppError('forbidden', 'No active grant for this venture and permission')
    }
  }
  return venture
}

/** Ventures visible to the caller (founder: all in org; others: only with an active venture:read grant). */
export async function listAuthorizedVentures(
  ctx: Ctx,
  permission: Permission = 'venture:read',
): Promise<VentureRow[]> {
  const { results } = await ctx.db
    .prepare('SELECT * FROM ventures WHERE organization_id = ? ORDER BY created_at, id')
    .bind(ctx.orgId)
    .all<VentureRow>()
  if (ctx.orgRole === 'founder' && ctx.actorType === 'human') return results
  const out: VentureRow[] = []
  for (const v of results) {
    if ((await grantedPermissions(ctx, v.id)).has(permission)) out.push(v)
  }
  return out
}
