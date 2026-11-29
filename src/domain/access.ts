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
 * Non-throwing, non-auditing permission probe for OPTIONAL sections of a response (e.g. evidence panels).
 * It never grants anything: callers must still have passed authorizeVenture for the primary resource.
 */
export async function hasVenturePermission(
  ctx: Ctx,
  ventureId: string,
  permission: Permission,
): Promise<boolean> {
  if (ctx.orgRole === 'founder' && ctx.actorType === 'human') return true
  return (await grantedPermissions(ctx, ventureId)).has(permission)
}

/** Narrow permission set an agent INSTANCE holds inside its own venture. No grant administration, no cross-venture reads. */
const AGENT_INSTANCE_PERMISSIONS: ReadonlySet<Permission> = new Set([
  'venture:read',
  'task:read',
  'task:execute',
  'approval:request',
])

/**
 * An agent acts under its own identity: an ACTIVE, non-retired instance bound to exactly this venture.
 * It never inherits the supervising human's grants or founder authority.
 */
async function agentInstanceInScope(ctx: Ctx, ventureId: string, permission: Permission): Promise<boolean> {
  if (ctx.actorType !== 'agent' || !ctx.actorInstanceId) return false
  if (!AGENT_INSTANCE_PERMISSIONS.has(permission)) return false
  const inst = await ctx.db
    .prepare(
      "SELECT 1 AS ok FROM agent_instances WHERE id = ? AND organization_id = ? AND venture_id = ? AND status <> 'retired'",
    )
    .bind(ctx.actorInstanceId, ctx.orgId, ventureId)
    .first()
  return !!inst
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
  if (!isFounder && (await agentInstanceInScope(ctx, venture.id, permission))) return venture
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
