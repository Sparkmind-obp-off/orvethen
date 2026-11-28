import { z } from 'zod'
import type { Ctx } from '../lib/context'
import { nowIso, requireFounder } from '../lib/context'
import { AppError } from '../lib/errors'
import { newId } from '../lib/ids'
import { PERMISSIONS, authorizeVenture, type VentureRow } from './access'
import { commit, guard } from './atomic'

const slug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/)

export const CreateVentureInput = z.object({
  slug,
  name: z.string().trim().min(1).max(120),
  dataClassification: z.enum(['internal', 'confidential', 'restricted']).default('confidential'),
  isDemo: z.boolean().default(false),
})

export async function createVenture(ctx: Ctx, raw: unknown): Promise<VentureRow> {
  requireFounder(ctx)
  const input = CreateVentureInput.safeParse(raw)
  if (!input.success)
    throw new AppError('validation_failed', 'Invalid venture', { details: input.error.flatten() })
  const id = newId('ven', ctx.clock())
  try {
    await commit(
      ctx,
      [
        ctx.db
          .prepare(
            `INSERT INTO ventures (id, organization_id, slug, name, status, data_classification, is_demo, created_at)
             VALUES (?,?,?,?,'active',?,?,?)`,
          )
          .bind(
            id,
            ctx.orgId,
            input.data.slug,
            input.data.name,
            input.data.dataClassification,
            input.data.isDemo ? 1 : 0,
            nowIso(ctx),
          ),
      ],
      {
        ventureId: id,
        action: 'venture.create',
        targetType: 'venture',
        targetId: id,
        decision: 'allow',
        payload: input.data,
      },
    )
  } catch (e) {
    if (/UNIQUE/i.test(String(e)) && /ventures/i.test(String(e)))
      throw new AppError('conflict', 'Venture slug already exists')
    throw e
  }
  return authorizeVenture(ctx, id, 'venture:read')
}

export const GrantInput = z.object({
  principalId: z.string().min(1),
  ventureId: z.string().min(1),
  permissions: z.array(z.enum(PERMISSIONS)).min(1),
  expiresAt: z.string().datetime().optional(),
})

export async function grantVenturePermissions(ctx: Ctx, raw: unknown): Promise<{ id: string }> {
  requireFounder(ctx)
  const input = GrantInput.safeParse(raw)
  if (!input.success)
    throw new AppError('validation_failed', 'Invalid grant', { details: input.error.flatten() })
  await authorizeVenture(ctx, input.data.ventureId, 'venture:read')
  const target = await ctx.db
    .prepare('SELECT id FROM principals WHERE id = ? AND organization_id = ?')
    .bind(input.data.principalId, ctx.orgId)
    .first()
  if (!target) throw new AppError('not_found', 'Principal not found')
  if (input.data.expiresAt && input.data.expiresAt <= nowIso(ctx)) {
    throw new AppError('validation_failed', 'Grant expiry must be in the future')
  }
  const id = newId('vgr', ctx.clock())
  await commit(
    ctx,
    [
      // Target principal must still be active in this org at commit time.
      guard(
        ctx.db,
        "EXISTS (SELECT 1 FROM principals WHERE id = ? AND organization_id = ? AND status = 'active')",
        input.data.principalId,
        ctx.orgId,
      ),
      ctx.db
        .prepare(
          `INSERT INTO venture_grants (id, organization_id, principal_id, venture_id, permissions, granted_by, expires_at, created_at)
           VALUES (?,?,?,?,?,?,?,?)`,
        )
        .bind(
          id,
          ctx.orgId,
          input.data.principalId,
          input.data.ventureId,
          JSON.stringify([...new Set(input.data.permissions)].sort()),
          ctx.principalId,
          input.data.expiresAt ?? null,
          nowIso(ctx),
        ),
    ],
    {
      ventureId: input.data.ventureId,
      action: 'grant.create',
      targetType: 'venture_grant',
      targetId: id,
      decision: 'allow',
      payload: input.data,
    },
    { conflictMessage: 'Principal is no longer active' },
  )
  return { id }
}

export async function revokeVentureGrant(ctx: Ctx, grantId: string): Promise<void> {
  requireFounder(ctx)
  const g = await ctx.db
    .prepare(
      'SELECT id, venture_id FROM venture_grants WHERE id = ? AND organization_id = ? AND revoked_at IS NULL',
    )
    .bind(grantId, ctx.orgId)
    .first<{ id: string; venture_id: string }>()
  if (!g) throw new AppError('not_found', 'Grant not found')
  await commit(
    ctx,
    [
      guard(
        ctx.db,
        'EXISTS (SELECT 1 FROM venture_grants WHERE id = ? AND organization_id = ? AND revoked_at IS NULL)',
        grantId,
        ctx.orgId,
      ),
      ctx.db
        .prepare('UPDATE venture_grants SET revoked_at = ? WHERE id = ? AND organization_id = ?')
        .bind(nowIso(ctx), grantId, ctx.orgId),
    ],
    {
      ventureId: g.venture_id,
      action: 'grant.revoke',
      targetType: 'venture_grant',
      targetId: grantId,
      decision: 'allow',
    },
    { conflictMessage: 'Grant was already revoked' },
  )
}
