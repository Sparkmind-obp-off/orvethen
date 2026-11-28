import type { Ctx } from '../lib/context'
import { AppError } from '../lib/errors'
import { redactSecrets, truncate } from '../runtime/redact'
import { authorizeVenture, listAuthorizedVentures, type VentureRow } from './access'
import type { ApprovalRow } from './approvals'
import type { AuditRow } from './audit'
import { listControls } from './controls'
import { listDepartments } from './organization'

const isFounder = (c: Ctx) => c.orgRole === 'founder' && c.actorType === 'human'

export interface VentureCard {
  venture: VentureRow
  tasks: Record<string, number>
  attention: number
  instances: number
  halted: boolean
}

const ATTENTION = ['awaiting_approval', 'reconciliation_required', 'failed', 'in_review']

async function taskCounts(ctx: Ctx, ventureId: string): Promise<Record<string, number>> {
  const { results } = await ctx.db
    .prepare(
      'SELECT status, COUNT(*) AS n FROM tasks WHERE organization_id = ? AND venture_id = ? GROUP BY status',
    )
    .bind(ctx.orgId, ventureId)
    .all<{ status: string; n: number }>()
  return Object.fromEntries(results.map((r) => [r.status, r.n]))
}

/** Everything is computed from persisted rows, only for ventures the caller is authorized to read. */
export async function commandCenter(ctx: Ctx) {
  const ventures = await listAuthorizedVentures(ctx, 'venture:read')
  const controls = isFounder(ctx) ? await listControls(ctx) : []
  const haltedKeys = new Set(controls.filter((c) => c.active === 1).map((c) => c.scope_key))
  const cards: VentureCard[] = []
  for (const v of ventures) {
    let tasks: Record<string, number> = {}
    try {
      tasks = await authorizeVenture(ctx, v.id, 'task:read').then(() => taskCounts(ctx, v.id))
    } catch {
      tasks = {} // venture visible but tasks not granted: show nothing rather than leaking counts
    }
    const inst = await ctx.db
      .prepare(
        "SELECT COUNT(*) AS n FROM agent_instances WHERE organization_id = ? AND venture_id = ? AND status <> 'retired'",
      )
      .bind(ctx.orgId, v.id)
      .first<{ n: number }>()
    cards.push({
      venture: v,
      tasks,
      attention: ATTENTION.reduce((a, s) => a + (tasks[s] ?? 0), 0),
      instances: Object.keys(tasks).length ? (inst?.n ?? 0) : 0,
      halted: haltedKeys.has('global') || haltedKeys.has(v.id),
    })
  }
  let pendingApprovals = 0
  if (isFounder(ctx)) {
    const r = await ctx.db
      .prepare("SELECT COUNT(*) AS n FROM approvals WHERE organization_id = ? AND status = 'submitted'")
      .bind(ctx.orgId)
      .first<{ n: number }>()
    pendingApprovals = r?.n ?? 0
  }
  return {
    ventures: cards,
    pendingApprovals,
    globalHalt: haltedKeys.has('global'),
    demo: ventures.some((v) => v.is_demo === 1),
  }
}

export async function ventureWorkspace(ctx: Ctx, ventureId: string) {
  const venture = await authorizeVenture(ctx, ventureId, 'venture:read')
  const tasks = await authorizeVenture(ctx, ventureId, 'task:read')
    .then(() => taskCounts(ctx, ventureId))
    .catch(() => null)
  const instances = await authorizeVenture(ctx, ventureId, 'workforce:read')
    .then(
      async () =>
        (
          await ctx.db
            .prepare(
              "SELECT i.id, i.status, i.authority_ceiling, i.reuse_count, i.last_active_at, r.code AS role_code, r.title AS role_title, (SELECT COUNT(*) FROM assignments a WHERE a.instance_id = i.id AND a.status = 'active') AS load FROM agent_instances i JOIN role_definitions r ON r.id = i.role_id WHERE i.organization_id = ? AND i.venture_id = ? ORDER BY i.created_at DESC LIMIT 100",
            )
            .bind(ctx.orgId, ventureId)
            .all()
        ).results,
    )
    .catch(() => null)
  return { venture, tasks, instances }
}

export async function listRuns(ctx: Ctx, ventureId: string) {
  await authorizeVenture(ctx, ventureId, 'task:read')
  const { results } = await ctx.db
    .prepare(
      'SELECT id, task_id, status, provider_id, model_ref, step_count, max_steps, tokens_used, token_budget, cost_used_units, cost_budget_units, error_code, created_at, updated_at FROM agent_runs WHERE organization_id = ? AND venture_id = ? ORDER BY created_at DESC LIMIT 100',
    )
    .bind(ctx.orgId, ventureId)
    .all()
  return results
}

export async function organizationOverview(ctx: Ctx) {
  const departments = await listDepartments(ctx)
  const { results: roles } = await ctx.db
    .prepare(
      'SELECT r.code, r.title, r.tier, r.mandate, r.authority_ceiling, r.status, r.cost_ceiling_units, r.max_concurrent, r.reviewer_role_code, d.code AS department FROM role_definitions r LEFT JOIN departments d ON d.id = r.department_id WHERE r.organization_id = ? ORDER BY r.tier, r.code',
    )
    .bind(ctx.orgId)
    .all<{ department: string | null }>()
  if (ctx.orgRole === 'member')
    throw new AppError('forbidden', 'Organization view requires executive, auditor or founder access')
  const candidates = await ctx.db
    .prepare("SELECT COUNT(*) AS n FROM workforce_candidates WHERE organization_id = ? AND status = 'active'")
    .bind(ctx.orgId)
    .first<{ n: number }>()
  return { departments, roles, activeCandidates: candidates?.n ?? 0 }
}

export interface AuditQuery {
  ventureId?: string
  limit?: number
  beforeSeq?: number
}

/** Founder: whole org. Everyone else: one venture, and only with audit:read on it. Org-level events are founder-only. */
export async function listAudit(ctx: Ctx, q: AuditQuery): Promise<AuditRow[]> {
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200)
  const before = q.beforeSeq ?? Number.MAX_SAFE_INTEGER
  if (q.ventureId) {
    await authorizeVenture(ctx, q.ventureId, 'audit:read')
    return (
      await ctx.db
        .prepare(
          'SELECT * FROM audit_events WHERE organization_id = ? AND venture_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?',
        )
        .bind(ctx.orgId, q.ventureId, before, limit)
        .all<AuditRow>()
    ).results
  }
  if (!isFounder(ctx))
    throw new AppError(
      'forbidden',
      'Org-wide audit requires the founder; pass a venture you hold audit:read on',
    )
  return (
    await ctx.db
      .prepare('SELECT * FROM audit_events WHERE organization_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?')
      .bind(ctx.orgId, before, limit)
      .all<AuditRow>()
  ).results
}

/** Approval view for the founder: exact payload shown redacted + truncated; the binding hash is the source of truth. */
export function presentApproval(a: ApprovalRow) {
  const { payload_json, nonce: _nonce, ...rest } = a
  return { ...rest, payload_preview: truncate(redactSecrets(payload_json), 2_000) }
}
