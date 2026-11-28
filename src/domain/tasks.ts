import { z } from 'zod'
import type { Stmt } from '../lib/db'
import type { Ctx } from '../lib/context'
import { nowIso } from '../lib/context'
import { AppError } from '../lib/errors'
import { hashPayload } from '../lib/hash'
import { newId } from '../lib/ids'
import { authorizeVenture } from './access'
import { appendAudit } from './audit'
import { commit, guard } from './atomic'
import { authorizeAction, evaluateForCtx } from './approvals'
import { haltState } from './controls'
import { LEVELS, type Level } from './policy'

export type TaskStatus =
  | 'draft'
  | 'ready'
  | 'policy_check'
  | 'awaiting_approval'
  | 'queued'
  | 'running'
  | 'validating'
  | 'in_review'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'reconciliation_required'

export const TERMINAL: ReadonlySet<TaskStatus> = new Set(['succeeded', 'failed', 'cancelled'])

/** Allowed transitions. Anything absent is rejected (e.g. draft -> running). */
export const TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  draft: ['ready', 'cancelled'],
  ready: ['policy_check', 'cancelled'],
  policy_check: ['awaiting_approval', 'queued', 'failed', 'cancelled'],
  awaiting_approval: ['queued', 'failed', 'cancelled'],
  queued: ['running', 'failed', 'cancelled'],
  running: ['validating', 'queued', 'failed', 'cancelled', 'reconciliation_required'],
  validating: ['in_review', 'succeeded', 'failed', 'cancelled'],
  in_review: ['succeeded', 'failed', 'cancelled'],
  reconciliation_required: ['succeeded', 'failed', 'queued', 'cancelled'],
  succeeded: [],
  failed: [],
  cancelled: [],
}
export const canTransition = (from: TaskStatus, to: TaskStatus) => TRANSITIONS[from].includes(to)

export const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 } as const

export interface TaskRow {
  id: string
  organization_id: string
  venture_id: string
  title: string
  goal: string
  status: TaskStatus
  priority: keyof typeof PRIORITY_RANK
  action_type: string
  payload_json: string
  payload_hash: string
  risk_class: string
  estimated_cost_units: number | null
  requires_review: number
  idempotency_key: string
  created_by: string
  assignee_instance_id: string | null
  approval_id: string | null
  deadline_at: string | null
  attempts: number
  max_attempts: number
  next_attempt_at: string | null
  lease_owner: string | null
  lease_expires_at: string | null
  last_error: string | null
  result_hash: string | null
  result_by: string | null
  reviewed_by: string | null
  cancel_note: string | null
  version: number
  created_at: string
  updated_at: string
}

export const CreateTaskInput = z.object({
  ventureId: z.string().min(1),
  title: z.string().trim().min(1).max(200),
  goal: z.string().trim().min(3).max(2000),
  actionType: z.string().min(1).default('draft.create'),
  payload: z.unknown().default(null),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  estimatedCostUnits: z.number().int().min(0).nullable().default(null),
  requiresReview: z.boolean().default(false),
  deadlineAt: z.string().datetime().optional(),
  maxAttempts: z.number().int().min(1).max(10).default(3),
  dependsOn: z.array(z.string()).max(50).default([]),
  idempotencyKey: z.string().min(8).max(128),
  actorCeiling: z.enum(LEVELS).optional(),
})

const BACKOFF_BASE_MS = 30_000
export const backoffMs = (attempt: number) =>
  Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1), 30 * 60_000)
export const LEASE_MS = 5 * 60_000

async function load(ctx: Ctx, taskId: string): Promise<TaskRow> {
  const t = await ctx.db
    .prepare('SELECT * FROM tasks WHERE id = ? AND organization_id = ?')
    .bind(taskId, ctx.orgId)
    .first<TaskRow>()
  if (!t) throw new AppError('not_found', 'Task not found')
  return t
}

/** Loads the task and re-authorizes against ITS venture (never a client-supplied one). */
async function loadAuthorized(
  ctx: Ctx,
  taskId: string,
  perm: 'task:read' | 'task:execute' | 'task:create',
): Promise<TaskRow> {
  const t = await load(ctx, taskId)
  await authorizeVenture(ctx, t.venture_id, perm)
  return t
}

/** Optimistic, status-guarded transition. Fails with conflict if anyone else moved the task. */
async function move(
  ctx: Ctx,
  t: TaskRow,
  to: TaskStatus,
  set: Record<string, unknown> = {},
  audit = `task.${to}`,
): Promise<TaskRow> {
  if (!canTransition(t.status, to))
    throw new AppError('invalid_transition', `Cannot move task from ${t.status} to ${to}`)
  const cols = Object.keys(set)
  const sql = `UPDATE tasks SET status = ?, version = version + 1, updated_at = ?${cols.map((c) => `, ${c} = ?`).join('')} WHERE id = ? AND status = ? AND version = ?`
  // Optimistic transition + audit in ONE atomic batch. The guard re-checks status AND version inside the
  // transaction, so a concurrent mover causes a clean conflict and neither the update nor the audit row persists.
  await commit(
    ctx,
    [
      guard(
        ctx.db,
        'EXISTS (SELECT 1 FROM tasks WHERE id = ? AND status = ? AND version = ?)',
        t.id,
        t.status,
        t.version,
      ),
      ctx.db
        .prepare(sql)
        .bind(to, nowIso(ctx), ...cols.map((c) => set[c] ?? null), t.id, t.status, t.version),
    ],
    {
      ventureId: t.venture_id,
      action: audit,
      targetType: 'task',
      targetId: t.id,
      decision: 'n/a',
      evidenceRef: `${t.status}->${to}`,
    },
    { conflictMessage: 'Task was modified concurrently' },
  )
  return load(ctx, t.id)
}

export async function createTask(ctx: Ctx, raw: unknown): Promise<{ task: TaskRow; replayed: boolean }> {
  const p = CreateTaskInput.safeParse(raw)
  if (!p.success) throw new AppError('validation_failed', 'Invalid task', { details: p.error.flatten() })
  const i = p.data
  await authorizeVenture(ctx, i.ventureId, 'task:create')
  const hash = await hashPayload({
    t: i.title,
    g: i.goal,
    a: i.actionType,
    p: i.payload ?? null,
    pr: i.priority,
    c: i.estimatedCostUnits,
    r: i.requiresReview,
    d: i.dependsOn.slice().sort(),
  })
  const existing = await ctx.db
    .prepare('SELECT * FROM tasks WHERE organization_id = ? AND venture_id = ? AND idempotency_key = ?')
    .bind(ctx.orgId, i.ventureId, i.idempotencyKey)
    .first<TaskRow & { payload_hash: string }>()
  if (existing) {
    const same =
      existing.payload_hash ===
      (await hashPayload({
        t: i.title,
        g: i.goal,
        a: i.actionType,
        p: i.payload ?? null,
        pr: i.priority,
        c: i.estimatedCostUnits,
        r: i.requiresReview,
        d: i.dependsOn.slice().sort(),
      }))
    if (!same) throw new AppError('conflict', 'Idempotency-Key reused with a different request')
    return { task: existing, replayed: true }
  }
  if (i.deadlineAt && i.deadlineAt <= nowIso(ctx))
    throw new AppError('validation_failed', 'Deadline must be in the future')
  for (const dep of i.dependsOn) {
    const d = await ctx.db
      .prepare('SELECT venture_id FROM tasks WHERE id = ? AND organization_id = ?')
      .bind(dep, ctx.orgId)
      .first<{ venture_id: string }>()
    if (!d || d.venture_id !== i.ventureId)
      throw new AppError('validation_failed', 'Dependency must be an existing task in the same venture')
  }
  const decision = await evaluateForCtx(ctx, {
    ventureId: i.ventureId,
    actionType: i.actionType,
    targetType: 'task',
    targetId: 'pending',
    payload: i.payload,
    rationale: i.goal.slice(0, 200).padEnd(5, '.'),
    estimatedCostUnits: i.estimatedCostUnits,
    recoveryPlan: 'n/a',
    actorCeiling: i.actorCeiling,
    ttlMinutes: 60,
  })
  const id = newId('tsk', ctx.clock())
  const ts = nowIso(ctx)
  for (const dep of i.dependsOn) await assertNoCycle(ctx, id, dep)
  const stmts: Stmt[] = [
    ctx.db
      .prepare(
        `INSERT INTO tasks (id, organization_id, venture_id, title, goal, priority, action_type, payload_json, payload_hash, risk_class,
           estimated_cost_units, requires_review, idempotency_key, created_by, deadline_at, max_attempts, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        id,
        ctx.orgId,
        i.ventureId,
        i.title,
        i.goal,
        i.priority,
        i.actionType,
        JSON.stringify(i.payload ?? null),
        hash,
        decision.risk,
        i.estimatedCostUnits,
        i.requiresReview || decision.risk === 'high' || decision.risk === 'unknown' ? 1 : 0,
        i.idempotencyKey,
        ctx.principalId,
        i.deadlineAt ?? null,
        i.maxAttempts,
        ts,
        ts,
      ),
  ]
  // Dependencies commit in the same batch as the task: no task without its declared dependencies.
  for (const dep of i.dependsOn)
    stmts.push(
      ctx.db
        .prepare('INSERT INTO task_dependencies (task_id, depends_on_task_id) VALUES (?,?)')
        .bind(id, dep),
    )
  try {
    await commit(ctx, stmts, {
      ventureId: i.ventureId,
      action: 'task.create',
      targetType: 'task',
      targetId: id,
      decision: 'allow',
      payload: { hash },
    })
  } catch (e) {
    if (/UNIQUE/i.test(String(e)) && /tasks\./i.test(String(e)))
      throw new AppError('conflict', 'Concurrent duplicate create', { retryable: true })
    throw e
  }
  return { task: await load(ctx, id), replayed: false }
}

async function assertNoCycle(ctx: Ctx, taskId: string, dependsOn: string): Promise<void> {
  // A cycle exists if dependsOn (transitively) depends on taskId.
  const seen = new Set<string>()
  const stack = [dependsOn]
  while (stack.length) {
    const cur = stack.pop() as string
    if (cur === taskId) throw new AppError('validation_failed', 'Dependency cycle detected')
    if (seen.has(cur)) continue
    seen.add(cur)
    const { results } = await ctx.db
      .prepare('SELECT depends_on_task_id AS d FROM task_dependencies WHERE task_id = ?')
      .bind(cur)
      .all<{ d: string }>()
    for (const r of results) stack.push(r.d)
  }
}

export async function addDependency(ctx: Ctx, taskId: string, dependsOn: string): Promise<void> {
  const t = await loadAuthorized(ctx, taskId, 'task:create')
  if (t.status !== 'draft' && t.status !== 'ready')
    throw new AppError('invalid_transition', 'Dependencies can only change before dispatch')
  const d = await load(ctx, dependsOn)
  if (d.venture_id !== t.venture_id)
    throw new AppError('validation_failed', 'Dependency must be in the same venture')
  await assertNoCycle(ctx, taskId, dependsOn)
  await commit(
    ctx,
    [
      guard(ctx.db, "EXISTS (SELECT 1 FROM tasks WHERE id = ? AND status IN ('draft','ready'))", taskId),
      ctx.db
        .prepare('INSERT OR IGNORE INTO task_dependencies (task_id, depends_on_task_id) VALUES (?,?)')
        .bind(taskId, dependsOn),
    ],
    {
      ventureId: t.venture_id,
      action: 'task.dependency',
      targetType: 'task',
      targetId: taskId,
      decision: 'n/a',
      evidenceRef: dependsOn,
    },
    { conflictMessage: 'Task was dispatched concurrently; dependencies are frozen' },
  )
}

export async function blockers(ctx: Ctx, taskId: string): Promise<Array<{ id: string; status: TaskStatus }>> {
  const { results } = await ctx.db
    .prepare(
      'SELECT t.id AS id, t.status AS status FROM task_dependencies d JOIN tasks t ON t.id = d.depends_on_task_id WHERE d.task_id = ? AND t.status <> ?',
    )
    .bind(taskId, 'succeeded')
    .all<{ id: string; status: TaskStatus }>()
  return results
}

export async function markReady(ctx: Ctx, taskId: string): Promise<TaskRow> {
  const t = await loadAuthorized(ctx, taskId, 'task:create')
  return move(ctx, t, 'ready')
}

/**
 * ready -> policy_check -> queued | awaiting_approval | failed.
 * Blocked while any dependency is unfinished; a failed/cancelled dependency fails this task (no silent hang).
 */
/** `ceiling` comes from trusted server code (the persisted role contract, M4), never from a client request. */
export async function dispatch(ctx: Ctx, taskId: string, opts: { ceiling?: Level } = {}): Promise<TaskRow> {
  let t = await loadAuthorized(ctx, taskId, 'task:execute')
  const halted = await haltState(ctx, t.venture_id)
  if (halted.global || halted.venture)
    throw new AppError('kill_switch_active', 'Execution halted by kill switch')
  const open = await blockers(ctx, t.id)
  const dead = open.find((b) => b.status === 'failed' || b.status === 'cancelled')
  if (dead) {
    t = await move(ctx, t, 'policy_check')
    return move(
      ctx,
      t,
      'failed',
      { last_error: `dependency_${dead.status}:${dead.id}` },
      'task.blocked_failed',
    )
  }
  if (open.length)
    throw new AppError('conflict', 'Task is blocked by unfinished dependencies', {
      details: { blockedBy: open.map((b) => b.id) },
    })
  t = await move(ctx, t, 'policy_check')
  const payload = JSON.parse(t.payload_json)
  try {
    const g = await authorizeAction(ctx, {
      ventureId: t.venture_id,
      actionType: t.action_type,
      targetType: 'task',
      targetId: t.id,
      payload,
      rationale: t.goal.slice(0, 200).padEnd(5, '.'),
      estimatedCostUnits: t.estimated_cost_units,
      actorCeiling: opts.ceiling,
    })
    return move(ctx, t, 'queued', { assignee_instance_id: t.assignee_instance_id }, `task.queued.${g.via}`)
  } catch (e) {
    if (e instanceof AppError && e.code === 'approval_required') return move(ctx, t, 'awaiting_approval')
    if (e instanceof AppError && (e.code === 'policy_denied' || e.code === 'budget_exceeded'))
      return move(ctx, t, 'failed', { last_error: `${e.code}:${e.message}`.slice(0, 300) }, 'task.denied')
    throw e
  }
}

/** Link a founder-approved request to an awaiting task and queue it (consumes the approval exactly once). */
export async function resumeWithApproval(
  ctx: Ctx,
  taskId: string,
  approvalId: string,
  idempotencyKey: string,
  opts: { ceiling?: Level } = {},
): Promise<TaskRow> {
  const t = await loadAuthorized(ctx, taskId, 'task:execute')
  if (t.status !== 'awaiting_approval')
    throw new AppError('invalid_transition', `Task is ${t.status}, not awaiting_approval`)
  await authorizeAction(
    ctx,
    {
      ventureId: t.venture_id,
      actionType: t.action_type,
      targetType: 'task',
      targetId: t.id,
      payload: JSON.parse(t.payload_json),
      rationale: t.goal.slice(0, 200).padEnd(5, '.'),
      estimatedCostUnits: t.estimated_cost_units,
      actorCeiling: opts.ceiling,
    },
    { approvalId, idempotencyKey },
  )
  return move(ctx, t, 'queued', { approval_id: approvalId }, 'task.queued.approval')
}

/** queued -> running. deliveryId makes duplicate delivery safe: same id replays, other id conflicts. */
export async function start(
  ctx: Ctx,
  taskId: string,
  deliveryId: string,
): Promise<{ task: TaskRow; replayed: boolean }> {
  if (!deliveryId || deliveryId.length < 4) throw new AppError('validation_failed', 'deliveryId required')
  let t = await loadAuthorized(ctx, taskId, 'task:execute')
  if (t.status === 'running') {
    if (t.lease_owner === deliveryId) return { task: t, replayed: true }
    throw new AppError('conflict', 'Task already running under another delivery')
  }
  const halted = await haltState(ctx, t.venture_id)
  if (halted.global || halted.venture)
    throw new AppError('kill_switch_active', 'Execution halted by kill switch')
  if (t.status !== 'queued') throw new AppError('invalid_transition', `Cannot start a ${t.status} task`)
  const now = nowIso(ctx)
  if (t.deadline_at && t.deadline_at <= now) {
    t = await move(ctx, t, 'failed', { last_error: 'deadline_exceeded' }, 'task.deadline_exceeded')
    return { task: t, replayed: false }
  }
  if (t.next_attempt_at && t.next_attempt_at > now)
    throw new AppError('conflict', 'Retry backoff not elapsed', {
      retryable: true,
      details: { notBefore: t.next_attempt_at },
    })
  const lease = new Date(ctx.clock().getTime() + LEASE_MS).toISOString()
  t = await move(ctx, t, 'running', {
    attempts: t.attempts + 1,
    lease_owner: deliveryId,
    lease_expires_at: lease,
    next_attempt_at: null,
  })
  return { task: t, replayed: false }
}

/** running -> validating. Only the lease owner may report a result; duplicates with the same hash are idempotent. */
export async function submitResult(
  ctx: Ctx,
  taskId: string,
  deliveryId: string,
  result: unknown,
): Promise<TaskRow> {
  const t = await loadAuthorized(ctx, taskId, 'task:execute')
  const h = await hashPayload(result ?? null)
  if (t.status === 'validating' && t.result_hash === h && t.lease_owner === deliveryId) return t
  if (t.status !== 'running') throw new AppError('invalid_transition', `Task is ${t.status}, not running`)
  if (t.lease_owner !== deliveryId) throw new AppError('forbidden', 'Not the lease owner')
  if (t.lease_expires_at && t.lease_expires_at <= nowIso(ctx))
    throw new AppError('conflict', 'Lease expired; task requires recovery')
  return move(ctx, t, 'validating', { result_hash: h, result_by: ctx.actorInstanceId ?? ctx.principalId })
}

/**
 * validating -> succeeded | in_review | failed.
 * Consequential (requires_review) work needs an independent reviewer: the validator cannot be the preparer.
 */
export async function validate(ctx: Ctx, taskId: string, ok: boolean, note = ''): Promise<TaskRow> {
  const t = await loadAuthorized(ctx, taskId, 'task:execute')
  if (!ok)
    return move(ctx, t, 'failed', {
      last_error: `validation_failed:${note}`.slice(0, 300),
      lease_owner: null,
      lease_expires_at: null,
    })
  return t.requires_review
    ? move(ctx, t, 'in_review', { lease_owner: null, lease_expires_at: null })
    : move(ctx, t, 'succeeded', { lease_owner: null, lease_expires_at: null })
}

export async function review(ctx: Ctx, taskId: string, approve: boolean, note = ''): Promise<TaskRow> {
  const t = await loadAuthorized(ctx, taskId, 'task:execute')
  const reviewer = ctx.actorInstanceId ?? ctx.principalId
  if (t.status !== 'in_review') throw new AppError('invalid_transition', `Task is ${t.status}, not in_review`)
  if (reviewer === t.result_by || ctx.principalId === t.created_by) {
    await appendAudit(ctx, {
      ventureId: t.venture_id,
      action: 'task.review',
      targetType: 'task',
      targetId: t.id,
      decision: 'deny',
      evidenceRef: 'separation_of_duties',
    })
    throw new AppError('policy_denied', 'Reviewer must be independent of the preparer')
  }
  return approve
    ? move(ctx, t, 'succeeded', { reviewed_by: reviewer })
    : move(ctx, t, 'failed', { reviewed_by: reviewer, last_error: `review_rejected:${note}`.slice(0, 300) })
}

/** Worker-reported failure. Retryable failures re-queue with exponential backoff until attempts are exhausted. */
export async function reportFailure(
  ctx: Ctx,
  taskId: string,
  deliveryId: string,
  error: string,
  opts: { retryable: boolean; outcomeUnknown?: boolean },
): Promise<TaskRow> {
  const t = await loadAuthorized(ctx, taskId, 'task:execute')
  if (t.status !== 'running') throw new AppError('invalid_transition', `Task is ${t.status}, not running`)
  if (t.lease_owner !== deliveryId) throw new AppError('forbidden', 'Not the lease owner')
  const msg = error.slice(0, 300)
  const clear = { lease_owner: null, lease_expires_at: null }
  if (opts.outcomeUnknown)
    return move(ctx, t, 'reconciliation_required', { ...clear, last_error: `unknown_outcome:${msg}` })
  if (opts.retryable && t.attempts < t.max_attempts) {
    const next = new Date(ctx.clock().getTime() + backoffMs(t.attempts)).toISOString()
    return move(
      ctx,
      t,
      'queued',
      { ...clear, last_error: msg, next_attempt_at: next },
      'task.retry_scheduled',
    )
  }
  return move(
    ctx,
    t,
    'failed',
    { ...clear, last_error: opts.retryable ? `retries_exhausted:${msg}` : msg },
    opts.retryable ? 'task.retries_exhausted' : 'task.failed',
  )
}

/** Cancel is a state change, NOT a rollback of external effects; the note says so for running tasks. */
export async function cancel(ctx: Ctx, taskId: string, reason: string, cascade = false): Promise<TaskRow> {
  const t = await loadAuthorized(ctx, taskId, 'task:execute')
  if (TERMINAL.has(t.status)) throw new AppError('invalid_transition', `Task already ${t.status}`)
  const note =
    t.status === 'running'
      ? `${reason} (running: remote side effects NOT rolled back; reconcile manually)`
      : reason
  const out = await move(ctx, t, 'cancelled', {
    cancel_note: note.slice(0, 300),
    lease_owner: null,
    lease_expires_at: null,
  })
  if (cascade) {
    const { results } = await ctx.db
      .prepare('SELECT task_id AS id FROM task_dependencies WHERE depends_on_task_id = ?')
      .bind(t.id)
      .all<{ id: string }>()
    for (const r of results) {
      const dep = await load(ctx, r.id)
      if (!TERMINAL.has(dep.status)) await cancel(ctx, dep.id, `upstream ${t.id} cancelled`, true)
    }
  }
  return out
}

/** Resolve a reconciliation_required task after human/system verification of the real-world outcome. */
export async function reconcile(
  ctx: Ctx,
  taskId: string,
  resolution: 'succeeded' | 'failed' | 'retry',
  note: string,
): Promise<TaskRow> {
  const t = await loadAuthorized(ctx, taskId, 'task:execute')
  if (t.status !== 'reconciliation_required')
    throw new AppError('invalid_transition', 'Task does not need reconciliation')
  if (!note.trim()) throw new AppError('validation_failed', 'Evidence note required')
  if (resolution === 'succeeded')
    return move(
      ctx,
      t,
      'succeeded',
      { last_error: null, reviewed_by: ctx.principalId },
      'task.reconciled_succeeded',
    )
  if (resolution === 'failed')
    return move(
      ctx,
      t,
      'failed',
      { last_error: `reconciled_failed:${note}`.slice(0, 300) },
      'task.reconciled_failed',
    )
  if (t.attempts >= t.max_attempts) throw new AppError('conflict', 'Retries exhausted')
  return move(ctx, t, 'queued', { next_attempt_at: null }, 'task.reconciled_retry')
}

/**
 * Recovery sweep: running tasks whose lease expired have an UNKNOWN outcome. They are never silently retried
 * (the side effect may have happened); they move to reconciliation_required. Overdue non-running work fails.
 */
export async function recoverStale(
  ctx: Ctx,
  ventureId: string,
): Promise<{ reconciled: string[]; expired: string[] }> {
  await authorizeVenture(ctx, ventureId, 'task:execute')
  const now = nowIso(ctx)
  const out = { reconciled: [] as string[], expired: [] as string[] }
  const stale = await ctx.db
    .prepare(
      "SELECT * FROM tasks WHERE organization_id = ? AND venture_id = ? AND status = 'running' AND lease_expires_at <= ?",
    )
    .bind(ctx.orgId, ventureId, now)
    .all<TaskRow>()
  for (const t of stale.results) {
    await move(
      ctx,
      t,
      'reconciliation_required',
      { lease_owner: null, lease_expires_at: null, last_error: 'lease_expired_unknown_outcome' },
      'task.recovered_stale',
    )
    out.reconciled.push(t.id)
  }
  const late = await ctx.db
    .prepare(
      "SELECT * FROM tasks WHERE organization_id = ? AND venture_id = ? AND status IN ('queued','awaiting_approval','ready') AND deadline_at IS NOT NULL AND deadline_at <= ?",
    )
    .bind(ctx.orgId, ventureId, now)
    .all<TaskRow>()
  for (const t of late.results) {
    await move(
      ctx,
      t,
      t.status === 'ready' ? 'cancelled' : 'failed',
      { last_error: 'deadline_exceeded', cancel_note: 'deadline_exceeded' },
      'task.deadline_exceeded',
    )
    out.expired.push(t.id)
  }
  return out
}

export async function getTask(ctx: Ctx, taskId: string): Promise<TaskRow> {
  return loadAuthorized(ctx, taskId, 'task:read')
}

export async function listTasks(ctx: Ctx, ventureId: string, status?: TaskStatus): Promise<TaskRow[]> {
  await authorizeVenture(ctx, ventureId, 'task:read')
  const q = status
    ? ctx.db
        .prepare('SELECT * FROM tasks WHERE organization_id = ? AND venture_id = ? AND status = ?')
        .bind(ctx.orgId, ventureId, status)
    : ctx.db
        .prepare('SELECT * FROM tasks WHERE organization_id = ? AND venture_id = ?')
        .bind(ctx.orgId, ventureId)
  const { results } = await q.all<TaskRow>()
  return results.sort(
    (a, b) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      a.created_at.localeCompare(b.created_at) ||
      a.id.localeCompare(b.id),
  )
}
