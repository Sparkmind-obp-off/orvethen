import type { Ctx } from '../lib/context'
import { requireFounder } from '../lib/context'
import { AppError } from '../lib/errors'
import { hashPayload } from '../lib/hash'
import { PERMISSIONS, authorizeVenture, hasVenturePermission } from './access'
import { requestApproval, type ApprovalRow } from './approvals'
import {
  MOCK_PROMPT_NAME,
  MOCK_PROMPT_TEXT,
  MOCK_PROVIDER_ID,
  SCENARIOS,
  isScenario,
  mockRuntimeDeps,
} from '../runtime/mock-deps'
import { redactSecrets, truncate } from '../runtime/redact'
import { cancelRun, executeRun, getRun, recordPrompt, startRun, type RunRow } from '../runtime/runner'
import type { AuditRow } from './audit'
import type { InstanceRow } from './workforce'

/**
 * The caller's OWN effective permissions on a venture, for the UI to decide which controls to show.
 * Read-only and non-auditing (no deny noise). It is a display hint only: every mutation is still authorized server-side.
 */
export async function myPermissions(ctx: Ctx, ventureId: string): Promise<string[]> {
  const v = await ctx.db
    .prepare('SELECT id FROM ventures WHERE id = ? AND organization_id = ?')
    .bind(ventureId, ctx.orgId)
    .first()
  if (!v) throw new AppError('not_found', 'Venture not found')
  const out: string[] = []
  for (const p of PERMISSIONS) if (await hasVenturePermission(ctx, ventureId, p)) out.push(p)
  return out
}

/* ------------------------------ Grants (founder) ------------------------------ */

export async function listPrincipals(ctx: Ctx) {
  requireFounder(ctx)
  const { results } = await ctx.db
    .prepare(
      `SELECT p.id, p.display_name AS name, p.type, p.status, m.role
       FROM principals p JOIN memberships m ON m.principal_id = p.id AND m.organization_id = p.organization_id
       WHERE p.organization_id = ? AND m.status = 'active' ORDER BY p.created_at, p.id`,
    )
    .bind(ctx.orgId)
    .all<{ id: string; name: string; type: string; status: string; role: string }>()
  return results
}

export interface GrantView {
  id: string
  principal_id: string
  principal_name: string
  permissions: string[]
  expires_at: string | null
  revoked_at: string | null
  created_at: string
  state: 'active' | 'expired' | 'revoked'
}

export async function listGrants(ctx: Ctx, ventureId: string): Promise<GrantView[]> {
  requireFounder(ctx)
  await authorizeVenture(ctx, ventureId, 'venture:read')
  const { results } = await ctx.db
    .prepare(
      `SELECT g.id, g.principal_id, p.display_name AS principal_name, g.permissions, g.expires_at, g.revoked_at, g.created_at
       FROM venture_grants g JOIN principals p ON p.id = g.principal_id
       WHERE g.organization_id = ? AND g.venture_id = ? ORDER BY g.created_at DESC, g.id DESC LIMIT 200`,
    )
    .bind(ctx.orgId, ventureId)
    .all<Omit<GrantView, 'permissions' | 'state'> & { permissions: string }>()
  const now = ctx.clock().toISOString()
  return results.map((g) => {
    let permissions: string[] = []
    try {
      permissions = JSON.parse(g.permissions) as string[]
    } catch {
      permissions = []
    }
    const state = g.revoked_at ? 'revoked' : g.expires_at && g.expires_at <= now ? 'expired' : 'active'
    return { ...g, permissions, state }
  })
}

/* ------------------------------ Workforce options and assignments ------------------------------ */

export async function workforceOptions(ctx: Ctx, ventureId: string) {
  await authorizeVenture(ctx, ventureId, 'workforce:assign')
  const { results: roles } = await ctx.db
    .prepare(
      "SELECT code, title, tier, authority_ceiling, max_concurrent, reviewer_role_code FROM role_definitions WHERE organization_id = ? AND status = 'active' ORDER BY tier, code",
    )
    .bind(ctx.orgId)
    .all()
  const { results: candidates } = await ctx.db
    .prepare(
      `SELECT c.id, c.kind, c.display_name, c.max_load,
        (SELECT COUNT(*) FROM assignments a JOIN agent_instances i ON i.id = a.instance_id
          WHERE i.candidate_id = c.id AND a.status = 'active' AND i.organization_id = c.organization_id) AS load
       FROM workforce_candidates c WHERE c.organization_id = ? AND c.status = 'active' ORDER BY c.created_at, c.id`,
    )
    .bind(ctx.orgId)
    .all()
  return { roles, candidates }
}

export async function listAssignments(ctx: Ctx, ventureId: string) {
  await authorizeVenture(ctx, ventureId, 'workforce:read')
  const { results } = await ctx.db
    .prepare(
      `SELECT a.id, a.task_id, t.title AS task_title, t.status AS task_status, a.assignment_role, a.instance_id, a.created_at,
              r.code AS role_code, r.title AS role_title,
              c.display_name AS candidate_name, i.status AS instance_status, i.authority_ceiling
       FROM assignments a JOIN agent_instances i ON i.id = a.instance_id JOIN tasks t ON t.id = a.task_id
       JOIN role_definitions r ON r.id = i.role_id JOIN workforce_candidates c ON c.id = i.candidate_id
       WHERE a.organization_id = ? AND a.venture_id = ? AND a.status = 'active' ORDER BY a.created_at, a.id`,
    )
    .bind(ctx.orgId, ventureId)
    .all()
  return results
}

/* ------------------------------ Bounded mock runs ------------------------------ */

async function ensureMockPrompt(ctx: Ctx): Promise<string> {
  const find = () =>
    ctx.db
      .prepare(
        "SELECT id FROM prompt_versions WHERE organization_id = ? AND name = ? AND status = 'active' AND system_text = ? ORDER BY version DESC LIMIT 1",
      )
      .bind(ctx.orgId, MOCK_PROMPT_NAME, MOCK_PROMPT_TEXT)
      .first<{ id: string }>()
  const have = await find()
  if (have) return have.id
  try {
    return (await recordPrompt(ctx, MOCK_PROMPT_NAME, MOCK_PROMPT_TEXT)).id
  } catch (e) {
    const again = await find() // lost a creation race
    if (again) return again.id
    if (e instanceof AppError && e.code === 'forbidden')
      throw new AppError(
        'forbidden',
        'The mock runner prompt has not been initialized; ask the founder to start the first run',
      )
    throw e
  }
}

export interface RunStartInput {
  taskId: string
  scenario: string
}

/** Start a bounded MOCK run for an assigned task. Scenario is a fixed server-side id; nothing else is client-controlled. */
export async function startMockRun(ctx: Ctx, input: RunStartInput): Promise<RunRow> {
  if (!isScenario(input.scenario)) throw new AppError('validation_failed', 'Unknown scenario')
  const task = await ctx.db
    .prepare('SELECT id, venture_id FROM tasks WHERE id = ? AND organization_id = ?')
    .bind(input.taskId, ctx.orgId)
    .first<{ id: string; venture_id: string }>()
  if (!task) throw new AppError('not_found', 'Task not found')
  await authorizeVenture(ctx, task.venture_id, 'task:execute')
  const open = await ctx.db
    .prepare(
      "SELECT COUNT(*) AS n FROM agent_runs WHERE task_id = ? AND organization_id = ? AND status IN ('queued','running','awaiting_approval')",
    )
    .bind(task.id, ctx.orgId)
    .first<{ n: number }>()
  if ((open?.n ?? 0) > 0) throw new AppError('conflict', 'This task already has an open run')
  const promptVersionId = await ensureMockPrompt(ctx)
  const deps = mockRuntimeDeps()
  const run = await startRun(ctx, deps, {
    taskId: task.id,
    promptVersionId,
    providerId: MOCK_PROVIDER_ID,
    modelRef: 'mock-model',
    outputSchema: 'summary',
    input: { scenario: input.scenario },
    maxSteps: 6,
    deadlineMs: 30_000,
    tokenBudget: 2_000,
    costBudgetUnits: 0,
  })
  return executeRun(ctx, deps, run.id)
}

interface Pending {
  tool: string
  input: unknown
  idx: number
}
const pendingOf = (r: RunRow): Pending | null => {
  if (!r.pending_json) return null
  try {
    return JSON.parse(r.pending_json) as Pending
  } catch {
    return null
  }
}
const toolTarget = (r: RunRow, p: Pending) => `${r.id}:${p.tool}`

/**
 * Ask for founder approval of the run's pending tool call.
 * The request is built ENTIRELY on the server from the persisted pending call and is raised under the AGENT identity
 * (never the founder's), so the approval is bound to exactly this tool, target and payload hash, and the human founder
 * remains the only party who can decide it. The client supplies only the run id.
 */
export async function requestRunApproval(ctx: Ctx, runId: string): Promise<ApprovalRow> {
  const run = await getRun(ctx, runId)
  await authorizeVenture(ctx, run.venture_id, 'task:execute')
  if (run.status !== 'awaiting_approval')
    throw new AppError('invalid_transition', `Run is ${run.status}, not awaiting approval`)
  const p = pendingOf(run)
  if (!p) throw new AppError('conflict', 'Run has no pending tool call')
  const tool = mockRuntimeDeps().tools[p.tool]
  if (!tool) throw new AppError('policy_denied', 'Pending tool is not registered')
  const inst = await ctx.db
    .prepare(
      "SELECT * FROM agent_instances WHERE id = ? AND organization_id = ? AND venture_id = ? AND status <> 'retired'",
    )
    .bind(run.instance_id, ctx.orgId, run.venture_id)
    .first<InstanceRow>()
  if (!inst) throw new AppError('policy_denied', 'Assigned instance is retired or out of scope')
  const parsed = tool.input.safeParse(p.input)
  if (!parsed.success) throw new AppError('validation_failed', 'Pending tool input is invalid')
  const hash = await hashPayload(parsed.data)
  const existing = await ctx.db
    .prepare(
      "SELECT * FROM approvals WHERE organization_id = ? AND target_id = ? AND payload_hash = ? AND status IN ('submitted','approved') ORDER BY created_at DESC LIMIT 1",
    )
    .bind(ctx.orgId, toolTarget(run, p), hash)
    .first<ApprovalRow>()
  if (existing) return existing
  const agentCtx: Ctx = {
    ...ctx,
    actorType: 'agent',
    actorInstanceId: inst.id,
    orgRole: ctx.orgRole === 'founder' ? 'member' : ctx.orgRole,
  }
  return requestApproval(agentCtx, {
    ventureId: run.venture_id,
    actionType: tool.actionType,
    targetType: 'tool',
    targetId: toolTarget(run, p),
    payload: parsed.data,
    rationale: `Agent run ${run.id} requests ${tool.name} (${tool.actionType})`,
    estimatedCostUnits: tool.costUnits,
    recoveryPlan: 'Simulated action only; nothing external is changed.',
    actorCeiling: inst.authority_ceiling,
    ttlMinutes: 60,
  })
}

/** Resume a paused run with an approval that belongs to THIS run's pending call. The runtime re-verifies the payload hash. */
export async function resumeMockRun(
  ctx: Ctx,
  runId: string,
  approvalId: string,
  idempotencyKey: string,
): Promise<RunRow> {
  const run = await getRun(ctx, runId)
  await authorizeVenture(ctx, run.venture_id, 'task:execute')
  if (run.status !== 'awaiting_approval')
    throw new AppError('invalid_transition', `Run is ${run.status}, not awaiting approval`)
  const p = pendingOf(run)
  if (!p) throw new AppError('conflict', 'Run has no pending tool call')
  const tool = mockRuntimeDeps().tools[p.tool]
  if (!tool) throw new AppError('policy_denied', 'Pending tool is not registered')
  const a = await ctx.db
    .prepare(
      'SELECT id, venture_id, target_id, action_type, payload_hash, status, expires_at FROM approvals WHERE id = ? AND organization_id = ?',
    )
    .bind(approvalId, ctx.orgId)
    .first<{
      id: string
      venture_id: string
      target_id: string
      action_type: string
      payload_hash: string
      status: string
      expires_at: string
    }>()
  // Pre-flight, read-only. A resume that cannot succeed must leave the run PAUSED: if it reached the runtime, the
  // runtime would deny the tool call and move on, consuming the pending call. These checks never change state; the
  // runtime still re-verifies scope and payload hash and consumes the approval atomically.
  if (!a || a.venture_id !== run.venture_id || a.target_id !== toolTarget(run, p))
    throw new AppError('approval_invalid', 'Approval does not belong to this run')
  if (a.status !== 'approved')
    throw new AppError('approval_invalid', `Approval is ${a.status}; the founder must approve it first`)
  if (a.expires_at <= ctx.clock().toISOString()) throw new AppError('approval_invalid', 'Approval expired')
  const parsed = tool.input.safeParse(p.input)
  if (!parsed.success) throw new AppError('validation_failed', 'Pending tool input is invalid')
  if (a.action_type !== tool.actionType || a.payload_hash !== (await hashPayload(parsed.data)))
    throw new AppError('approval_invalid', 'Approval does not match the pending payload')
  return executeRun(ctx, mockRuntimeDeps(), run.id, { approvalId, idempotencyKey })
}

export const cancelMockRun = (ctx: Ctx, runId: string, reason: string) => cancelRun(ctx, runId, reason)

export interface RunDetail {
  run: Omit<RunRow, 'input_json' | 'pending_json' | 'organization_id'> & { scenario: string | null }
  pending: { tool: string; input_preview: string; action_type: string | null } | null
  steps: Array<{
    idx: number
    kind: string
    status: string
    tool_name: string | null
    error_code: string | null
    content: string | null
  }>
  approval: {
    id: string
    status: string
    expires_at: string
    payload_hash: string
    action_type: string
    risk_class: string
    autonomy_level: string
  } | null
  evidence: Array<
    Pick<AuditRow, 'seq' | 'occurred_at' | 'action' | 'decision' | 'actor_type' | 'target_type' | 'hash'>
  > | null
}

export async function runDetail(ctx: Ctx, runId: string): Promise<RunDetail> {
  const r = await getRun(ctx, runId)
  const { input_json, pending_json, organization_id: _o, ...safe } = r
  let scenario: string | null = null
  try {
    const i = JSON.parse(input_json) as { scenario?: unknown }
    scenario = typeof i.scenario === 'string' ? i.scenario : null
  } catch {
    scenario = null
  }
  const p = pendingOf(r)
  const tools = mockRuntimeDeps().tools
  const { results: steps } = await ctx.db
    .prepare(
      'SELECT idx, kind, status, tool_name, error_code, content_json FROM agent_steps WHERE run_id = ? ORDER BY idx',
    )
    .bind(r.id)
    .all<{
      idx: number
      kind: string
      status: string
      tool_name: string | null
      error_code: string | null
      content_json: string | null
    }>()
  let approval: RunDetail['approval'] = null
  if (p) {
    approval =
      (await ctx.db
        .prepare(
          'SELECT id, status, expires_at, payload_hash, action_type, risk_class, autonomy_level FROM approvals WHERE organization_id = ? AND target_id = ? ORDER BY created_at DESC LIMIT 1',
        )
        .bind(ctx.orgId, toolTarget(r, p))
        .first<NonNullable<RunDetail['approval']>>()) ?? null
  }
  let evidence: RunDetail['evidence'] = null
  if (await hasVenturePermission(ctx, r.venture_id, 'audit:read')) {
    const { results } = await ctx.db
      .prepare(
        `SELECT seq, occurred_at, action, decision, actor_type, target_type, hash FROM audit_events
         WHERE organization_id = ? AND venture_id = ? AND (target_id = ? OR target_id LIKE ? OR approval_id IN (SELECT id FROM approvals WHERE organization_id = ? AND target_id LIKE ?))
         ORDER BY seq DESC LIMIT 50`,
      )
      .bind(ctx.orgId, r.venture_id, r.id, `${r.id}:%`, ctx.orgId, `${r.id}:%`)
      .all<NonNullable<RunDetail['evidence']>[number]>()
    evidence = results
  }
  return {
    run: { ...safe, scenario },
    pending: p
      ? {
          tool: p.tool,
          input_preview: truncate(redactSecrets(JSON.stringify(p.input ?? null)), 500),
          action_type: tools[p.tool]?.actionType ?? null,
        }
      : null,
    steps: steps.map((s) => ({
      idx: s.idx,
      kind: s.kind,
      status: s.status,
      tool_name: s.tool_name,
      error_code: s.error_code,
      content: s.content_json ? truncate(redactSecrets(s.content_json), 800) : null,
    })),
    approval,
    evidence,
  }
}

export const scenarioCatalog = () =>
  Object.entries(SCENARIOS).map(([id, s]) => ({ id, label: s.label, description: s.description }))
