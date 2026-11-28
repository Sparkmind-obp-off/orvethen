import type { Ctx } from '../lib/context'
import { nowIso, requireFounder } from '../lib/context'
import { newId } from '../lib/ids'
import { authorizeVenture } from './access'
import { commit } from './atomic'

export async function setKillSwitch(
  ctx: Ctx,
  scope: 'global' | 'venture',
  ventureId: string | null,
  active: boolean,
  reason: string,
): Promise<void> {
  requireFounder(ctx)
  if (scope === 'venture') await authorizeVenture(ctx, ventureId, 'venture:read')
  const key = scope === 'global' ? 'global' : (ventureId as string)
  // Single atomic upsert + audit (no UPDATE-then-INSERT gap).
  await commit(
    ctx,
    [
      ctx.db
        .prepare(
          `INSERT INTO system_controls (id, organization_id, scope, scope_key, active, reason, changed_by, changed_at)
           VALUES (?,?,?,?,?,?,?,?)
           ON CONFLICT(organization_id, scope_key) DO UPDATE SET
             active = excluded.active, reason = excluded.reason, changed_by = excluded.changed_by, changed_at = excluded.changed_at`,
        )
        .bind(
          newId('ctl', ctx.clock()),
          ctx.orgId,
          scope,
          key,
          active ? 1 : 0,
          reason,
          ctx.principalId,
          nowIso(ctx),
        ),
    ],
    {
      ventureId: scope === 'venture' ? ventureId : null,
      action: active ? 'control.halt' : 'control.resume',
      targetType: 'system_control',
      targetId: key,
      decision: 'allow',
      payload: { reason },
    },
  )
}

export async function haltState(ctx: Ctx, ventureId: string): Promise<{ global: boolean; venture: boolean }> {
  const { results } = await ctx.db
    .prepare(
      'SELECT scope_key, active FROM system_controls WHERE organization_id = ? AND scope_key IN (?, ?)',
    )
    .bind(ctx.orgId, 'global', ventureId)
    .all<{ scope_key: string; active: number }>()
  return {
    global: results.some((r) => r.scope_key === 'global' && r.active === 1),
    venture: results.some((r) => r.scope_key === ventureId && r.active === 1),
  }
}

export async function listControls(ctx: Ctx) {
  const { results } = await ctx.db
    .prepare(
      'SELECT scope, scope_key, active, reason, changed_at FROM system_controls WHERE organization_id = ? ORDER BY scope_key',
    )
    .bind(ctx.orgId)
    .all<{ scope: string; scope_key: string; active: number; reason: string; changed_at: string }>()
  return results
}
