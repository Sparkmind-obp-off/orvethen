import { z } from 'zod'
import type { Stmt } from '../lib/db'
import type { Ctx } from '../lib/context'
import { nowIso, requireFounder } from '../lib/context'
import { AppError } from '../lib/errors'
import { newId } from '../lib/ids'
import { authorizeVenture } from './access'
import { appendAudit } from './audit'
import { commit, guard } from './atomic'
import { ensureCompetency, hasActiveSharedService, type RoleRow } from './organization'
import { ACTION_CATALOG, LEVELS, levelRank, type Level } from './policy'
import type { TaskRow } from './tasks'

export interface CandidateRow {
  id: string
  organization_id: string
  kind: 'human' | 'agent'
  display_name: string
  principal_id: string | null
  status: 'active' | 'inactive'
  max_load: number
}

export interface InstanceRow {
  id: string
  organization_id: string
  venture_id: string
  role_id: string
  candidate_id: string
  supervisor_principal_id: string
  status: 'active' | 'idle' | 'retired'
  authority_ceiling: Exclude<Level, 'A4'>
  cost_ceiling_units: number
  reuse_count: number
  created_at: string
  last_active_at: string
  retired_at: string | null
  retire_reason: string | null
}

export const CandidateInput = z.object({
  kind: z.enum(['human', 'agent']),
  displayName: z.string().trim().min(1).max(120),
  principalId: z.string().optional(),
  maxLoad: z.number().int().min(1).max(20).default(2),
  competencies: z
    .array(z.object({ code: z.string().min(1), level: z.number().int().min(1).max(5) }))
    .default([]),
})

export async function registerCandidate(ctx: Ctx, raw: unknown): Promise<CandidateRow> {
  requireFounder(ctx)
  const p = CandidateInput.safeParse(raw)
  if (!p.success) throw new AppError('validation_failed', 'Invalid candidate', { details: p.error.flatten() })
  const c = p.data
  if (c.principalId) {
    const pr = await ctx.db
      .prepare('SELECT id FROM principals WHERE id = ? AND organization_id = ?')
      .bind(c.principalId, ctx.orgId)
      .first()
    if (!pr) throw new AppError('not_found', 'Principal not found')
  }
  const id = newId('wfc', ctx.clock())
  const stmts: Stmt[] = [
    ctx.db
      .prepare(
        'INSERT INTO workforce_candidates (id, organization_id, kind, display_name, principal_id, max_load, created_at) VALUES (?,?,?,?,?,?,?)',
      )
      .bind(id, ctx.orgId, c.kind, c.displayName, c.principalId ?? null, c.maxLoad, nowIso(ctx)),
  ]
  for (const k of c.competencies) {
    stmts.push(
      ctx.db
        .prepare('INSERT OR IGNORE INTO competencies (id, organization_id, code, name) VALUES (?,?,?,?)')
        .bind(newId('cmp', ctx.clock()), ctx.orgId, k.code, k.code),
      ctx.db
        .prepare(
          'INSERT OR REPLACE INTO candidate_competencies (candidate_id, competency_id, level) SELECT ?, id, ? FROM competencies WHERE organization_id = ? AND code = ?',
        )
        .bind(id, k.level, ctx.orgId, k.code),
    )
  }
  await commit(ctx, stmts, {
    action: 'workforce.candidate_register',
    targetType: 'workforce_candidate',
    targetId: id,
    decision: 'allow',
    payload: c,
  })
  return (await ctx.db
    .prepare('SELECT * FROM workforce_candidates WHERE id = ?')
    .bind(id)
    .first<CandidateRow>())!
}

export async function setCandidateStatus(ctx: Ctx, id: string, status: 'active' | 'inactive'): Promise<void> {
  requireFounder(ctx)
  const exists = await ctx.db
    .prepare('SELECT 1 AS ok FROM workforce_candidates WHERE id = ? AND organization_id = ?')
    .bind(id, ctx.orgId)
    .first()
  if (!exists) throw new AppError('not_found', 'Candidate not found')
  await commit(
    ctx,
    [
      ctx.db
        .prepare('UPDATE workforce_candidates SET status = ? WHERE id = ? AND organization_id = ?')
        .bind(status, id, ctx.orgId),
    ],
    {
      action: `workforce.candidate_${status}`,
      targetType: 'workforce_candidate',
      targetId: id,
      decision: 'allow',
    },
  )
}

const parseJson = <T>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

export interface MatchFailure {
  code: string
  detail: string
}

/**
 * Pure-ish eligibility check (reads only). Returns every failure so callers and the UI can explain a refusal.
 * Fail closed: any unmet condition blocks assignment.
 */
export async function checkEligibility(
  ctx: Ctx,
  task: TaskRow,
  role: RoleRow,
  candidate: CandidateRow,
  ventureClass: string,
  assignmentRole: 'assignee' | 'reviewer',
  preparer?: { roleCode: string; candidateId: string },
): Promise<MatchFailure[]> {
  const f: MatchFailure[] = []
  if (role.status !== 'active')
    f.push({ code: 'role_inactive', detail: `Role ${role.code} is ${role.status}` })
  if (candidate.status !== 'active') f.push({ code: 'candidate_inactive', detail: 'Candidate is not active' })

  // Permissions: capability is the task's action type; empty list = nothing permitted (least privilege).
  const caps = parseJson<string[]>(role.permitted_capabilities, [])
  const needed = assignmentRole === 'reviewer' ? 'review.task' : task.action_type
  if (!caps.includes(needed))
    f.push({ code: 'capability_not_permitted', detail: `Role does not permit ${needed}` })
  const classes = parseJson<string[]>(role.permitted_data_classes, [])
  if (!classes.includes(ventureClass))
    f.push({ code: 'data_class_not_permitted', detail: `Role cannot handle ${ventureClass} data` })
  const prohibited = parseJson<string[]>(role.prohibited_actions, [])
  if (prohibited.includes(task.action_type))
    f.push({ code: 'action_prohibited', detail: `Role prohibits ${task.action_type}` })

  // Authority ceiling vs the action's catalog level (unknown actions are treated as A3).
  if (assignmentRole === 'assignee') {
    const level = (ACTION_CATALOG[task.action_type]?.level ?? 'A3') as Level
    if (level === 'A4' || levelRank(level) > levelRank(role.authority_ceiling)) {
      f.push({
        code: 'authority_ceiling',
        detail: `Action level ${level} exceeds role ceiling ${role.authority_ceiling}`,
      })
    }
    const cost = task.estimated_cost_units ?? 0
    if (cost > role.cost_ceiling_units)
      f.push({
        code: 'cost_ceiling',
        detail: `Estimated cost ${cost} exceeds role ceiling ${role.cost_ceiling_units}`,
      })
  }

  // Competencies.
  const { results: req } = await ctx.db
    .prepare(
      'SELECT c.code AS code, rc.minimum_level AS min FROM role_competencies rc JOIN competencies c ON c.id = rc.competency_id WHERE rc.role_id = ?',
    )
    .bind(role.id)
    .all<{ code: string; min: number }>()
  const { results: have } = await ctx.db
    .prepare(
      'SELECT c.code AS code, cc.level AS level FROM candidate_competencies cc JOIN competencies c ON c.id = cc.competency_id WHERE cc.candidate_id = ?',
    )
    .bind(candidate.id)
    .all<{ code: string; level: number }>()
  const lv = new Map(have.map((h) => [h.code, h.level]))
  for (const r of req) {
    if ((lv.get(r.code) ?? 0) < r.min)
      f.push({
        code: 'insufficient_competency',
        detail: `${r.code}: need ${r.min}, has ${lv.get(r.code) ?? 0}`,
      })
  }

  // Corporate (executive-tier) roles serve a venture only through an explicit, active shared-service grant.
  if (role.tier === 'executive' && !(await hasActiveSharedService(ctx, task.venture_id, role.id))) {
    f.push({
      code: 'no_shared_service_grant',
      detail: 'Executive role has no active shared-service grant for this venture',
    })
  }

  // Role-combination / separation-of-duties rules.
  if (assignmentRole === 'reviewer' && preparer) {
    if (preparer.candidateId === candidate.id)
      f.push({ code: 'reviewer_not_independent', detail: 'Reviewer is the same candidate as the preparer' })
    if (preparer.roleCode === role.code)
      f.push({ code: 'reviewer_same_role', detail: 'Reviewer must hold a different role than the preparer' })
  }
  return f
}

async function candidateLoad(ctx: Ctx, candidateId: string): Promise<number> {
  const r = await ctx.db
    .prepare(
      "SELECT COUNT(*) AS n FROM assignments a JOIN agent_instances i ON i.id = a.instance_id WHERE i.candidate_id = ? AND a.status = 'active' AND i.organization_id = ?",
    )
    .bind(candidateId, ctx.orgId)
    .first<{ n: number }>()
  return r?.n ?? 0
}
async function instanceLoad(ctx: Ctx, instanceId: string): Promise<number> {
  const r = await ctx.db
    .prepare("SELECT COUNT(*) AS n FROM assignments WHERE instance_id = ? AND status = 'active'")
    .bind(instanceId)
    .first<{ n: number }>()
  return r?.n ?? 0
}

async function loadTask(ctx: Ctx, taskId: string): Promise<TaskRow> {
  const t = await ctx.db
    .prepare('SELECT * FROM tasks WHERE id = ? AND organization_id = ?')
    .bind(taskId, ctx.orgId)
    .first<TaskRow>()
  if (!t) throw new AppError('not_found', 'Task not found')
  return t
}

export interface AssignResult {
  assignmentId: string
  instance: InstanceRow
  reused: boolean
}

async function assign(
  ctx: Ctx,
  taskId: string,
  roleCode: string,
  candidateId: string,
  assignmentRole: 'assignee' | 'reviewer',
): Promise<AssignResult> {
  const task = await loadTask(ctx, taskId)
  const venture = await authorizeVenture(ctx, task.venture_id, 'workforce:assign')
  const role = await ctx.db
    .prepare('SELECT * FROM role_definitions WHERE organization_id = ? AND code = ?')
    .bind(ctx.orgId, roleCode)
    .first<RoleRow>()
  const cand = await ctx.db
    .prepare('SELECT * FROM workforce_candidates WHERE id = ? AND organization_id = ?')
    .bind(candidateId, ctx.orgId)
    .first<CandidateRow>()
  if (!role) throw new AppError('not_found', 'Role not found')
  if (!cand) throw new AppError('not_found', 'Candidate not found')
  if (['succeeded', 'failed', 'cancelled'].includes(task.status))
    throw new AppError('invalid_transition', `Cannot assign a ${task.status} task`)

  let preparer: { roleCode: string; candidateId: string } | undefined
  if (assignmentRole === 'reviewer') {
    const a = await ctx.db
      .prepare(
        "SELECT r.code AS role_code, i.candidate_id AS candidate_id FROM assignments a JOIN agent_instances i ON i.id = a.instance_id JOIN role_definitions r ON r.id = i.role_id WHERE a.task_id = ? AND a.assignment_role = 'assignee' AND a.status = 'active'",
      )
      .bind(task.id)
      .first<{ role_code: string; candidate_id: string }>()
    // A reviewer cannot be assigned for work that has no preparer yet, and the preparer's role dictates the reviewer role.
    if (!a)
      throw new AppError('policy_denied', 'Assign a preparer before a reviewer', {
        details: { failures: [{ code: 'no_preparer', detail: 'No active assignee' }] },
      })
    preparer = { roleCode: a.role_code, candidateId: a.candidate_id }
    const prepRole = await ctx.db
      .prepare('SELECT reviewer_role_code FROM role_definitions WHERE organization_id = ? AND code = ?')
      .bind(ctx.orgId, a.role_code)
      .first<{ reviewer_role_code: string | null }>()
    if (prepRole?.reviewer_role_code && prepRole.reviewer_role_code !== role.code) {
      throw new AppError('policy_denied', 'Reviewer role does not match the preparer role contract', {
        details: {
          failures: [{ code: 'wrong_reviewer_role', detail: `Expected ${prepRole.reviewer_role_code}` }],
        },
      })
    }
  }

  const failures = await checkEligibility(
    ctx,
    task,
    role,
    cand,
    venture.data_classification,
    assignmentRole,
    preparer,
  )
  if (failures.length) {
    await appendAudit(ctx, {
      ventureId: task.venture_id,
      action: `workforce.assign_${assignmentRole}`,
      targetType: 'task',
      targetId: task.id,
      decision: 'deny',
      evidenceRef: failures.map((x) => x.code).join(','),
    })
    throw new AppError('policy_denied', `Assignment refused: ${failures.map((x) => x.code).join(', ')}`, {
      details: { failures },
    })
  }

  // Capacity: per-candidate and per-instance. Checked before any instance is created.
  if ((await candidateLoad(ctx, cand.id)) >= cand.max_load) {
    await appendAudit(ctx, {
      ventureId: task.venture_id,
      action: `workforce.assign_${assignmentRole}`,
      targetType: 'task',
      targetId: task.id,
      decision: 'deny',
      evidenceRef: 'no_capacity',
    })
    throw new AppError('conflict', 'Candidate has no capacity', {
      retryable: true,
      details: { failures: [{ code: 'no_capacity', detail: 'candidate at max_load' }] },
    })
  }

  // Reuse an existing, non-retired, venture-scoped instance with spare capacity; otherwise create one on demand.
  const { results: pool } = await ctx.db
    .prepare(
      "SELECT * FROM agent_instances WHERE organization_id = ? AND venture_id = ? AND role_id = ? AND candidate_id = ? AND status IN ('active','idle') ORDER BY created_at, rowid",
    )
    .bind(ctx.orgId, task.venture_id, role.id, cand.id)
    .all<InstanceRow>()
  let instance: InstanceRow | undefined
  for (const i of pool) {
    if ((await instanceLoad(ctx, i.id)) < role.max_concurrent) {
      instance = i
      break
    }
  }
  let reused = false
  const now = nowIso(ctx)
  const stmts: Stmt[] = []
  // Capacity and uniqueness are re-checked INSIDE the transaction so two concurrent assignments cannot both pass.
  stmts.push(
    guard(
      ctx.db,
      `(SELECT COUNT(*) FROM assignments a JOIN agent_instances i ON i.id = a.instance_id
         WHERE i.candidate_id = ? AND a.status = 'active' AND i.organization_id = ?) < ?`,
      cand.id,
      ctx.orgId,
      cand.max_load,
    ),
    guard(
      ctx.db,
      "NOT EXISTS (SELECT 1 FROM assignments WHERE task_id = ? AND assignment_role = ? AND status = 'active')",
      task.id,
      assignmentRole,
    ),
  )
  if (instance) {
    reused = true
    stmts.push(
      guard(
        ctx.db,
        "EXISTS (SELECT 1 FROM agent_instances WHERE id = ? AND status <> 'retired') AND (SELECT COUNT(*) FROM assignments WHERE instance_id = ? AND status = 'active') < ?",
        instance.id,
        instance.id,
        role.max_concurrent,
      ),
      ctx.db
        .prepare(
          "UPDATE agent_instances SET status = 'active', reuse_count = reuse_count + 1, last_active_at = ? WHERE id = ? AND status <> 'retired'",
        )
        .bind(now, instance.id),
    )
  } else {
    const newInstanceId = newId('agi', ctx.clock())
    // Instance ceilings are the role's own contract values; they can never exceed the role.
    stmts.push(
      ctx.db
        .prepare(
          'INSERT INTO agent_instances (id, organization_id, venture_id, role_id, candidate_id, supervisor_principal_id, status, authority_ceiling, cost_ceiling_units, created_at, last_active_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        )
        .bind(
          newInstanceId,
          ctx.orgId,
          task.venture_id,
          role.id,
          cand.id,
          ctx.principalId,
          'active',
          role.authority_ceiling,
          role.cost_ceiling_units,
          now,
          now,
        ),
    )
    instance = { id: newInstanceId } as InstanceRow
  }
  const aid = newId('asg', ctx.clock())
  stmts.push(
    ctx.db
      .prepare(
        'INSERT INTO assignments (id, organization_id, venture_id, task_id, instance_id, assignment_role, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
      )
      .bind(aid, ctx.orgId, task.venture_id, task.id, instance.id, assignmentRole, ctx.principalId, now),
  )
  if (assignmentRole === 'assignee') {
    stmts.push(
      ctx.db
        .prepare('UPDATE tasks SET assignee_instance_id = ?, updated_at = ? WHERE id = ?')
        .bind(instance.id, now, task.id),
    )
  }
  try {
    await commit(
      ctx,
      stmts,
      {
        ventureId: task.venture_id,
        action: `workforce.assign_${assignmentRole}`,
        targetType: 'task',
        targetId: task.id,
        decision: 'allow',
        evidenceRef: `${instance.id}${reused ? ':reused' : ':created'}`,
      },
      { conflictMessage: 'Assignment conflicts with concurrent workforce changes' },
    )
  } catch (e) {
    if (/UNIQUE/i.test(String(e)) && /assignments/i.test(String(e)))
      throw new AppError('conflict', `Task already has an active ${assignmentRole}`)
    throw e
  }
  return {
    assignmentId: aid,
    instance: (await ctx.db
      .prepare('SELECT * FROM agent_instances WHERE id = ?')
      .bind(instance.id)
      .first<InstanceRow>())!,
    reused,
  }
}

export const assignTask = (ctx: Ctx, taskId: string, roleCode: string, candidateId: string) =>
  assign(ctx, taskId, roleCode, candidateId, 'assignee')
export const assignReviewer = (ctx: Ctx, taskId: string, roleCode: string, candidateId: string) =>
  assign(ctx, taskId, roleCode, candidateId, 'reviewer')

/** Release a task's active assignments; instances with no remaining work go idle (reusable). */
export async function releaseAssignments(ctx: Ctx, taskId: string): Promise<number> {
  const task = await loadTask(ctx, taskId)
  await authorizeVenture(ctx, task.venture_id, 'workforce:assign')
  const { results } = await ctx.db
    .prepare("SELECT id, instance_id FROM assignments WHERE task_id = ? AND status = 'active'")
    .bind(task.id)
    .all<{ id: string; instance_id: string }>()
  const now = nowIso(ctx)
  if (results.length === 0) return 0
  const stmts: Stmt[] = []
  for (const a of results) {
    stmts.push(
      ctx.db
        .prepare(
          "UPDATE assignments SET status = 'released', released_at = ? WHERE id = ? AND status = 'active'",
        )
        .bind(now, a.id),
      // Idle only if NO active assignment remains for the instance (evaluated after the release above, in-transaction).
      ctx.db
        .prepare(
          "UPDATE agent_instances SET status = 'idle', last_active_at = ? WHERE id = ? AND status = 'active' AND NOT EXISTS (SELECT 1 FROM assignments WHERE instance_id = ? AND status = 'active')",
        )
        .bind(now, a.instance_id, a.instance_id),
    )
  }
  await commit(ctx, stmts, {
    ventureId: task.venture_id,
    action: 'workforce.release',
    targetType: 'task',
    targetId: task.id,
    decision: 'allow',
    evidenceRef: String(results.length),
  })
  return results.length
}

const UNASSIGNABLE: ReadonlySet<string> = new Set(['draft', 'ready', 'awaiting_approval', 'queued'])

/**
 * Remove ONE active assignment (assignee or reviewer) from a task.
 * - Only while the task has not started executing: draft/ready/awaiting_approval/queued.
 * - Refused while a run for the task is queued/running/awaiting approval (cancel the run first).
 * - Clearing the assignee, releasing the assignment, idling an instance with no remaining work, and the audit row
 *   all commit in ONE batch; the task/run state is re-checked inside the transaction.
 */
export async function unassignTask(
  ctx: Ctx,
  taskId: string,
  assignmentRole: 'assignee' | 'reviewer' = 'assignee',
): Promise<{ released: boolean }> {
  const task = await loadTask(ctx, taskId)
  await authorizeVenture(ctx, task.venture_id, 'workforce:assign')
  if (!UNASSIGNABLE.has(task.status))
    throw new AppError('invalid_transition', `Cannot unassign while the task is ${task.status}`)
  const a = await ctx.db
    .prepare(
      "SELECT id, instance_id FROM assignments WHERE task_id = ? AND assignment_role = ? AND status = 'active' AND organization_id = ?",
    )
    .bind(task.id, assignmentRole, ctx.orgId)
    .first<{ id: string; instance_id: string }>()
  if (!a) throw new AppError('not_found', `No active ${assignmentRole} on this task`)
  const open = await ctx.db
    .prepare(
      "SELECT COUNT(*) AS n FROM agent_runs WHERE task_id = ? AND organization_id = ? AND status IN ('queued','running','awaiting_approval')",
    )
    .bind(task.id, ctx.orgId)
    .first<{ n: number }>()
  if ((open?.n ?? 0) > 0)
    throw new AppError('conflict', 'A run for this task is still open; cancel it before unassigning')
  const now = nowIso(ctx)
  const stmts: Stmt[] = [
    guard(
      ctx.db,
      "EXISTS (SELECT 1 FROM tasks WHERE id = ? AND status IN ('draft','ready','awaiting_approval','queued')) AND NOT EXISTS (SELECT 1 FROM agent_runs WHERE task_id = ? AND status IN ('queued','running','awaiting_approval')) AND EXISTS (SELECT 1 FROM assignments WHERE id = ? AND status = 'active')",
      task.id,
      task.id,
      a.id,
    ),
    ctx.db
      .prepare(
        "UPDATE assignments SET status = 'released', released_at = ? WHERE id = ? AND status = 'active'",
      )
      .bind(now, a.id),
    ctx.db
      .prepare(
        "UPDATE agent_instances SET status = 'idle', last_active_at = ? WHERE id = ? AND status = 'active' AND NOT EXISTS (SELECT 1 FROM assignments WHERE instance_id = ? AND status = 'active')",
      )
      .bind(now, a.instance_id, a.instance_id),
  ]
  if (assignmentRole === 'assignee')
    stmts.push(
      ctx.db
        .prepare('UPDATE tasks SET assignee_instance_id = NULL, updated_at = ? WHERE id = ?')
        .bind(now, task.id),
    )
  await commit(
    ctx,
    stmts,
    {
      ventureId: task.venture_id,
      action: `workforce.unassign_${assignmentRole}`,
      targetType: 'task',
      targetId: task.id,
      decision: 'allow',
      evidenceRef: a.instance_id,
    },
    { conflictMessage: 'Task or run changed while unassigning' },
  )
  return { released: true }
}

export async function retireInstance(ctx: Ctx, instanceId: string, reason: string): Promise<InstanceRow> {
  const inst = await ctx.db
    .prepare('SELECT * FROM agent_instances WHERE id = ? AND organization_id = ?')
    .bind(instanceId, ctx.orgId)
    .first<InstanceRow>()
  if (!inst) throw new AppError('not_found', 'Instance not found')
  await authorizeVenture(ctx, inst.venture_id, 'workforce:assign')
  if (inst.status === 'retired') throw new AppError('conflict', 'Instance already retired')
  if ((await instanceLoad(ctx, inst.id)) > 0)
    throw new AppError('conflict', 'Instance has active assignments; release them first')
  await commit(
    ctx,
    [
      guard(
        ctx.db,
        "NOT EXISTS (SELECT 1 FROM assignments WHERE instance_id = ? AND status = 'active')",
        inst.id,
      ),
      ctx.db
        .prepare(
          "UPDATE agent_instances SET status = 'retired', retired_at = ?, retire_reason = ? WHERE id = ? AND status <> 'retired'",
        )
        .bind(nowIso(ctx), reason.slice(0, 300), inst.id),
    ],
    {
      ventureId: inst.venture_id,
      action: 'workforce.retire',
      targetType: 'agent_instance',
      targetId: inst.id,
      decision: 'allow',
      evidenceRef: reason.slice(0, 100),
    },
    { conflictMessage: 'Instance gained an active assignment; retire aborted' },
  )
  return (await ctx.db
    .prepare('SELECT * FROM agent_instances WHERE id = ?')
    .bind(inst.id)
    .first<InstanceRow>())!
}

/** Retire instances idle longer than `idleMs`. Prevents silent accumulation of standing agents. */
export async function retireIdle(ctx: Ctx, ventureId: string, idleMs: number): Promise<string[]> {
  await authorizeVenture(ctx, ventureId, 'workforce:assign')
  const cutoff = new Date(ctx.clock().getTime() - idleMs).toISOString()
  const { results } = await ctx.db
    .prepare(
      "SELECT id FROM agent_instances WHERE organization_id = ? AND venture_id = ? AND status = 'idle' AND last_active_at <= ?",
    )
    .bind(ctx.orgId, ventureId, cutoff)
    .all<{ id: string }>()
  for (const r of results) await retireInstance(ctx, r.id, 'idle_timeout')
  return results.map((r) => r.id)
}

/** Authority ceiling of the instance assigned to a task, for trusted callers to pass to the policy gate. */
export async function ceilingForTask(ctx: Ctx, taskId: string): Promise<Level | undefined> {
  const task = await loadTask(ctx, taskId)
  await authorizeVenture(ctx, task.venture_id, 'task:read')
  if (!task.assignee_instance_id) return undefined
  const i = await ctx.db
    .prepare(
      "SELECT authority_ceiling FROM agent_instances WHERE id = ? AND organization_id = ? AND venture_id = ? AND status <> 'retired'",
    )
    .bind(task.assignee_instance_id, ctx.orgId, task.venture_id)
    .first<{ authority_ceiling: Level }>()
  return i?.authority_ceiling
}

export async function listInstances(
  ctx: Ctx,
  ventureId: string,
): Promise<Array<InstanceRow & { role_code: string; load: number }>> {
  await authorizeVenture(ctx, ventureId, 'workforce:read')
  const { results } = await ctx.db
    .prepare(
      'SELECT i.*, r.code AS role_code, (SELECT COUNT(*) FROM assignments a WHERE a.instance_id = i.id AND a.status = ?) AS load FROM agent_instances i JOIN role_definitions r ON r.id = i.role_id WHERE i.organization_id = ? AND i.venture_id = ? ORDER BY i.created_at, i.id',
    )
    .bind('active', ctx.orgId, ventureId)
    .all<InstanceRow & { role_code: string; load: number }>()
  return results
}
export const AUTHORITY = LEVELS
