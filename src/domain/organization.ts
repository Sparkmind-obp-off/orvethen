import { z } from 'zod'
import type { Stmt } from '../lib/db'
import type { Ctx } from '../lib/context'
import { nowIso, requireFounder } from '../lib/context'
import { AppError } from '../lib/errors'
import { newId } from '../lib/ids'
import { authorizeVenture } from './access'
import { appendAudit } from './audit'
import { commit, guard } from './atomic'

export const FUNCTIONAL_DOMAINS: ReadonlyArray<readonly [string, string]> = [
  ['strategy', 'Strategy & Corporate Development'],
  ['research', 'Research, Market & Business Intelligence'],
  ['product', 'Product Management & Product Design'],
  ['engineering', 'Engineering, Data & AI'],
  ['quality', 'Quality, Reliability & Delivery Assurance'],
  ['brand', 'Brand, Marketing & Communications'],
  ['gtm', 'Go-to-Market & Revenue Operations'],
  ['sales', 'Sales & Account Management'],
  ['bizdev', 'Business Development, Partnerships & Channels'],
  ['finance', 'Finance, Accounting & Tax Operations'],
  ['bizops', 'Business Operations & Administration'],
  ['procurement', 'Procurement & Vendor Management'],
  ['support', 'Customer Support, Success & Retention'],
  ['people', 'People, Talent & Learning'],
  ['legal', 'Legal, Risk & Compliance'],
  ['security', 'Security, Privacy & Trust'],
  ['audit', 'Internal Audit & Performance Assurance'],
]

export const AUTHORITY_LEVELS = ['A0', 'A1', 'A2', 'A3'] as const

export const RoleInput = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_]{1,48}$/),
  title: z.string().trim().min(1).max(120),
  tier: z.enum(['executive', 'management', 'professional']),
  departmentCode: z.string().optional(),
  mandate: z.string().trim().min(10).max(1000),
  authorityCeiling: z.enum(AUTHORITY_LEVELS).default('A1'),
  inputs: z.array(z.string()).default([]),
  outputs: z.array(z.string()).default([]),
  permittedCapabilities: z.array(z.string()).default([]),
  permittedDataClasses: z.array(z.enum(['internal', 'confidential', 'restricted'])).default(['internal']),
  prohibitedActions: z.array(z.string()).default([]),
  kpis: z.array(z.string()).default([]),
  reviewerRoleCode: z.string().optional(),
  escalationRoleCode: z.string().optional(),
  costCeilingUnits: z.number().int().min(0).default(0),
  maxConcurrent: z.number().int().min(1).max(50).default(1),
  competencies: z
    .array(z.object({ code: z.string(), minimumLevel: z.number().int().min(1).max(5) }))
    .default([]),
})
export type RoleInputT = z.infer<typeof RoleInput>

export interface RoleRow {
  id: string
  organization_id: string
  department_id: string | null
  code: string
  title: string
  tier: 'executive' | 'management' | 'professional'
  mandate: string
  authority_ceiling: 'A0' | 'A1' | 'A2' | 'A3'
  permitted_capabilities: string
  permitted_data_classes: string
  prohibited_actions: string
  kpis: string
  reviewer_role_code: string | null
  escalation_role_code: string | null
  cost_ceiling_units: number
  max_concurrent: number
  status: 'active' | 'dormant' | 'retired'
}

export async function ensureDepartments(ctx: Ctx): Promise<void> {
  requireFounder(ctx)
  let n = 0
  for (const [i, [code, name]] of FUNCTIONAL_DOMAINS.entries()) {
    const r = await ctx.db
      .prepare(
        'INSERT OR IGNORE INTO departments (id, organization_id, code, name, domain_no, created_at) VALUES (?,?,?,?,?,?)',
      )
      .bind(newId('dep', ctx.clock()), ctx.orgId, code, name, i + 1, nowIso(ctx))
      .run()
    n += r.meta.changes
  }
  if (n > 0)
    await appendAudit(ctx, {
      action: 'department.seed',
      targetType: 'department',
      targetId: 'functional_domains',
      decision: 'allow',
      payload: { added: n },
    })
}

export async function ensureCompetency(ctx: Ctx, code: string, name = code): Promise<string> {
  const ex = await ctx.db
    .prepare('SELECT id FROM competencies WHERE organization_id = ? AND code = ?')
    .bind(ctx.orgId, code)
    .first<{ id: string }>()
  if (ex) return ex.id
  const id = newId('cmp', ctx.clock())
  await ctx.db
    .prepare('INSERT INTO competencies (id, organization_id, code, name) VALUES (?,?,?,?)')
    .bind(id, ctx.orgId, code, name)
    .run()
  return id
}

export async function createRole(ctx: Ctx, raw: unknown): Promise<RoleRow> {
  requireFounder(ctx)
  const p = RoleInput.safeParse(raw)
  if (!p.success)
    throw new AppError('validation_failed', 'Invalid role contract', { details: p.error.flatten() })
  const r = p.data
  if (r.authorityCeiling === 'A3') {
    // A3 requires exact action-specific delegation at runtime; the role may carry the ceiling only if it has a reviewer.
    if (!r.reviewerRoleCode) throw new AppError('validation_failed', 'A3 ceiling requires a reviewer role')
  }
  if (r.reviewerRoleCode && r.reviewerRoleCode === r.code) {
    throw new AppError('validation_failed', 'A role cannot review itself')
  }
  let departmentId: string | null = null
  if (r.departmentCode) {
    const d = await ctx.db
      .prepare('SELECT id FROM departments WHERE organization_id = ? AND code = ?')
      .bind(ctx.orgId, r.departmentCode)
      .first<{ id: string }>()
    if (!d) throw new AppError('validation_failed', 'Unknown department')
    departmentId = d.id
  }
  const id = newId('rol', ctx.clock())
  const stmts: Stmt[] = [
    ctx.db
      .prepare(
        `INSERT INTO role_definitions (id, organization_id, department_id, code, title, tier, mandate, authority_ceiling,
           inputs, outputs, permitted_capabilities, permitted_data_classes, prohibited_actions, kpis, reviewer_role_code,
           escalation_role_code, cost_ceiling_units, max_concurrent, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        id,
        ctx.orgId,
        departmentId,
        r.code,
        r.title,
        r.tier,
        r.mandate,
        r.authorityCeiling,
        JSON.stringify(r.inputs),
        JSON.stringify(r.outputs),
        JSON.stringify(r.permittedCapabilities),
        JSON.stringify(r.permittedDataClasses),
        JSON.stringify(r.prohibitedActions),
        JSON.stringify(r.kpis),
        r.reviewerRoleCode ?? null,
        r.escalationRoleCode ?? null,
        r.costCeilingUnits,
        r.maxConcurrent,
        nowIso(ctx),
      ),
  ]
  // Competencies are created and linked in the SAME atomic batch as the role: a failure on any competency
  // leaves no half-defined role behind.
  for (const c of r.competencies) {
    stmts.push(
      ctx.db
        .prepare('INSERT OR IGNORE INTO competencies (id, organization_id, code, name) VALUES (?,?,?,?)')
        .bind(newId('cmp', ctx.clock()), ctx.orgId, c.code, c.code),
      ctx.db
        .prepare(
          'INSERT INTO role_competencies (role_id, competency_id, minimum_level) SELECT ?, id, ? FROM competencies WHERE organization_id = ? AND code = ?',
        )
        .bind(id, c.minimumLevel, ctx.orgId, c.code),
    )
  }
  try {
    await commit(ctx, stmts, {
      action: 'role.create',
      targetType: 'role_definition',
      targetId: id,
      decision: 'allow',
      payload: r,
    })
  } catch (e) {
    if (/UNIQUE/i.test(String(e)) && /role_definitions/i.test(String(e)))
      throw new AppError('conflict', 'Role code already exists')
    throw e
  }
  return (await getRoleByCode(ctx, r.code))!
}

export async function getRoleByCode(ctx: Ctx, code: string): Promise<RoleRow | null> {
  return ctx.db
    .prepare('SELECT * FROM role_definitions WHERE organization_id = ? AND code = ?')
    .bind(ctx.orgId, code)
    .first<RoleRow>()
}

export async function listRoles(ctx: Ctx): Promise<RoleRow[]> {
  if (ctx.orgRole === 'member')
    throw new AppError('forbidden', 'Role catalog requires executive, auditor or founder access')
  const { results } = await ctx.db
    .prepare('SELECT * FROM role_definitions WHERE organization_id = ? ORDER BY tier, code')
    .bind(ctx.orgId)
    .all<RoleRow>()
  return results
}

export async function listDepartments(ctx: Ctx) {
  const { results } = await ctx.db
    .prepare('SELECT id, code, name, domain_no FROM departments WHERE organization_id = ? ORDER BY domain_no')
    .bind(ctx.orgId)
    .all<{ id: string; code: string; name: string; domain_no: number }>()
  return results
}

/** Explicit, revocable grant that lets a corporate role serve exactly one venture. */
export async function grantSharedService(
  ctx: Ctx,
  input: { ventureId: string; roleCode: string; scope: string; expiresAt?: string },
): Promise<{ id: string }> {
  requireFounder(ctx)
  await authorizeVenture(ctx, input.ventureId, 'venture:read')
  const role = await getRoleByCode(ctx, input.roleCode)
  if (!role) throw new AppError('not_found', 'Role not found')
  const id = newId('ssg', ctx.clock())
  await commit(
    ctx,
    [
      ctx.db
        .prepare(
          'INSERT INTO shared_service_grants (id, organization_id, venture_id, role_id, scope, granted_by, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?)',
        )
        .bind(
          id,
          ctx.orgId,
          input.ventureId,
          role.id,
          input.scope,
          ctx.principalId,
          input.expiresAt ?? null,
          nowIso(ctx),
        ),
    ],
    {
      ventureId: input.ventureId,
      action: 'shared_service.grant',
      targetType: 'shared_service_grant',
      targetId: id,
      decision: 'allow',
      payload: input,
    },
  )
  return { id }
}

export async function revokeSharedService(ctx: Ctx, id: string): Promise<void> {
  requireFounder(ctx)
  const g = await ctx.db
    .prepare(
      'SELECT venture_id FROM shared_service_grants WHERE id = ? AND organization_id = ? AND revoked_at IS NULL',
    )
    .bind(id, ctx.orgId)
    .first<{ venture_id: string }>()
  if (!g) throw new AppError('not_found', 'Grant not found')
  await commit(
    ctx,
    [
      guard(
        ctx.db,
        'EXISTS (SELECT 1 FROM shared_service_grants WHERE id = ? AND organization_id = ? AND revoked_at IS NULL)',
        id,
        ctx.orgId,
      ),
      ctx.db
        .prepare('UPDATE shared_service_grants SET revoked_at = ? WHERE id = ? AND organization_id = ?')
        .bind(nowIso(ctx), id, ctx.orgId),
    ],
    {
      ventureId: g.venture_id,
      action: 'shared_service.revoke',
      targetType: 'shared_service_grant',
      targetId: id,
      decision: 'allow',
    },
    { conflictMessage: 'Grant was already revoked' },
  )
}

export async function hasActiveSharedService(ctx: Ctx, ventureId: string, roleId: string): Promise<boolean> {
  const row = await ctx.db
    .prepare(
      'SELECT 1 AS ok FROM shared_service_grants WHERE organization_id = ? AND venture_id = ? AND role_id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)',
    )
    .bind(ctx.orgId, ventureId, roleId, nowIso(ctx))
    .first()
  return !!row
}
