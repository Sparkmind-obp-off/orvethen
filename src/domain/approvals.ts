import { z } from 'zod'
import type { Stmt } from '../lib/db'
import type { Ctx } from '../lib/context'
import { nowIso, requireFounder } from '../lib/context'
import { AppError } from '../lib/errors'
import { canonicalJson, hashPayload } from '../lib/hash'
import { newId } from '../lib/ids'
import { authorizeVenture } from './access'
import { appendAudit } from './audit'
import { commit, guard } from './atomic'
import { haltState } from './controls'
import { ACTION_CATALOG, LEVELS, evaluatePolicy, type Level, type PolicyDecision, type Risk } from './policy'

export interface ApprovalRow {
  id: string
  organization_id: string
  venture_id: string
  action_type: string
  target_type: string
  target_id: string
  payload_hash: string
  payload_json: string
  rationale: string
  risk_class: Risk
  autonomy_level: Level
  estimated_cost_units: number | null
  recovery_plan: string
  nonce: string
  status: 'submitted' | 'approved' | 'rejected' | 'expired' | 'invalidated' | 'consumed'
  requested_by: string
  decided_by: string | null
  decision_reason: string | null
  decided_at: string | null
  expires_at: string
  consumed_at: string | null
  consumed_idempotency_key: string | null
  created_at: string
}

export const ActionRequest = z.object({
  ventureId: z.string().min(1),
  actionType: z.string().min(1),
  targetType: z.string().min(1).max(64),
  targetId: z.string().min(1).max(128),
  payload: z.unknown(),
  rationale: z.string().trim().min(5).max(1000),
  estimatedCostUnits: z.number().int().min(0).nullable().default(null),
  recoveryPlan: z
    .string()
    .trim()
    .min(3)
    .max(1000)
    .default('Revert via audit trail; no external side effect.'),
  actorCeiling: z.enum(LEVELS).optional(),
  ttlMinutes: z
    .number()
    .int()
    .min(1)
    .max(7 * 24 * 60)
    .default(60),
})
export type ActionRequestT = z.infer<typeof ActionRequest>

const isHumanFounder = (ctx: Ctx) => ctx.orgRole === 'founder' && ctx.actorType === 'human'
/** Non-founders default to A1 unless a persisted role contract supplies a higher ceiling. */
const ceilingOf = (ctx: Ctx, c?: Level): Level => (isHumanFounder(ctx) ? 'A3' : (c ?? 'A1'))

export async function evaluateForCtx(ctx: Ctx, req: ActionRequestT): Promise<PolicyDecision> {
  const venture = await authorizeVenture(
    ctx,
    req.ventureId,
    req.actionType.startsWith('observe') ? 'venture:read' : 'task:execute',
  )
  const halted = await haltState(ctx, venture.id)
  return evaluatePolicy({
    actionType: req.actionType,
    actor: { type: ctx.actorType, isFounder: isHumanFounder(ctx), ceiling: ceilingOf(ctx, req.actorCeiling) },
    halted,
    ventureStatus: venture.status,
    estimatedCostUnits: req.estimatedCostUnits,
  })
}

/** Create an approval request bound to the exact action, target, venture and canonical payload hash. */
export async function requestApproval(ctx: Ctx, raw: unknown): Promise<ApprovalRow> {
  const p = ActionRequest.safeParse(raw)
  if (!p.success)
    throw new AppError('validation_failed', 'Invalid action request', { details: p.error.flatten() })
  const req = p.data
  const decision = await evaluateForCtx(ctx, req)
  if (decision.decision === 'deny') {
    await appendAudit(ctx, {
      ventureId: req.ventureId,
      action: `approval.request.${req.actionType}`,
      targetType: req.targetType,
      targetId: req.targetId,
      decision: 'deny',
      payload: req.payload,
    })
    throw new AppError('policy_denied', decision.reasons.join('; '), { details: { code: decision.code } })
  }
  if (decision.decision === 'allow') {
    throw new AppError('validation_failed', 'Action does not require approval')
  }
  const hash = await hashPayload(req.payload ?? null)
  const id = newId('apr', ctx.clock())
  const expires = new Date(ctx.clock().getTime() + req.ttlMinutes * 60_000).toISOString()
  await commit(
    ctx,
    [
      ctx.db
        .prepare(
          `INSERT INTO approvals (id, organization_id, venture_id, action_type, target_type, target_id, payload_hash, payload_json,
                rationale, risk_class, autonomy_level, estimated_cost_units, recovery_plan, nonce, requested_by, expires_at, created_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          id,
          ctx.orgId,
          req.ventureId,
          req.actionType,
          req.targetType,
          req.targetId,
          hash,
          canonicalJson(req.payload ?? null),
          req.rationale,
          decision.risk,
          decision.level,
          req.estimatedCostUnits,
          req.recoveryPlan,
          newId('non', ctx.clock()),
          ctx.principalId,
          expires,
          nowIso(ctx),
        ),
    ],
    {
      ventureId: req.ventureId,
      action: 'approval.request',
      targetType: 'approval',
      targetId: id,
      decision: 'approval_required',
      approvalId: id,
      payload: { hash, actionType: req.actionType },
    },
  )
  return (await getApproval(ctx, id))!
}

export async function getApproval(ctx: Ctx, id: string): Promise<ApprovalRow | null> {
  const row = await ctx.db
    .prepare('SELECT * FROM approvals WHERE id = ? AND organization_id = ?')
    .bind(id, ctx.orgId)
    .first<ApprovalRow>()
  if (!row) return null
  if (!isHumanFounder(ctx)) {
    // Non-founders may only see approvals for ventures they are granted on, plus their own requests.
    if (row.requested_by !== ctx.principalId) await authorizeVenture(ctx, row.venture_id, 'approval:request')
  }
  return row
}

export async function listApprovals(ctx: Ctx, status?: ApprovalRow['status']): Promise<ApprovalRow[]> {
  requireFounder(ctx)
  const q = status
    ? ctx.db
        .prepare('SELECT * FROM approvals WHERE organization_id = ? AND status = ? ORDER BY created_at DESC')
        .bind(ctx.orgId, status)
    : ctx.db
        .prepare('SELECT * FROM approvals WHERE organization_id = ? ORDER BY created_at DESC')
        .bind(ctx.orgId)
  return (await q.all<ApprovalRow>()).results
}

/** Only a human founder can decide. A model/agent/system principal can never approve (including its own request). */
export async function decideApproval(
  ctx: Ctx,
  id: string,
  decision: 'approved' | 'rejected',
  reason: string,
): Promise<ApprovalRow> {
  requireFounder(ctx)
  const a = await getApproval(ctx, id)
  if (!a) throw new AppError('not_found', 'Approval not found')
  if (a.status !== 'submitted') throw new AppError('conflict', `Approval is already ${a.status}`)
  if (a.expires_at <= nowIso(ctx)) {
    await commit(
      ctx,
      [ctx.db.prepare("UPDATE approvals SET status='expired' WHERE id = ? AND status='submitted'").bind(id)],
      {
        ventureId: a.venture_id,
        action: 'approval.expire',
        targetType: 'approval',
        targetId: id,
        decision: 'deny',
        approvalId: id,
      },
    )
    throw new AppError('approval_invalid', 'Approval request expired')
  }
  await commit(
    ctx,
    [
      guard(ctx.db, "EXISTS (SELECT 1 FROM approvals WHERE id = ? AND status = 'submitted')", id),
      ctx.db
        .prepare(
          "UPDATE approvals SET status = ?, decided_by = ?, decision_reason = ?, decided_at = ? WHERE id = ? AND status = 'submitted'",
        )
        .bind(decision, ctx.principalId, reason, nowIso(ctx), id),
    ],
    {
      ventureId: a.venture_id,
      action: `approval.${decision}`,
      targetType: 'approval',
      targetId: id,
      decision: decision === 'approved' ? 'allow' : 'deny',
      approvalId: id,
      payload: { reason },
    },
    { conflictMessage: 'Approval changed concurrently' },
  )
  return (await getApproval(ctx, id))!
}

export interface ConsumeInput {
  approvalId: string
  ventureId: string
  actionType: string
  targetId: string
  payload: unknown
  idempotencyKey: string
}

/**
 * Validate and atomically consume an approval for ONE execution.
 * - Any mismatch of venture/action/target/payload => the approval is INVALIDATED and must be re-requested.
 * - Expired => rejected. Already consumed => replay is rejected, except an identical idempotency key which
 *   returns `replayed: true` so callers must not re-execute the side effect.
 */
export async function consumeApproval(
  ctx: Ctx,
  input: ConsumeInput,
): Promise<{ approval: ApprovalRow; replayed: boolean }> {
  if (!input.idempotencyKey || input.idempotencyKey.length < 8)
    throw new AppError('validation_failed', 'Idempotency-Key required (>= 8 chars)')
  const a = await ctx.db
    .prepare('SELECT * FROM approvals WHERE id = ? AND organization_id = ?')
    .bind(input.approvalId, ctx.orgId)
    .first<ApprovalRow>()
  if (!a) throw new AppError('approval_invalid', 'Approval not found')
  await authorizeVenture(ctx, a.venture_id, 'task:execute')

  const fail = async (msg: string, invalidate: boolean): Promise<never> => {
    const stmts: Stmt[] = invalidate
      ? [
          ctx.db
            .prepare(
              "UPDATE approvals SET status='invalidated' WHERE id = ? AND status IN ('submitted','approved')",
            )
            .bind(a.id),
        ]
      : []
    await commit(ctx, stmts, {
      ventureId: a.venture_id,
      action: 'approval.consume',
      targetType: 'approval',
      targetId: a.id,
      decision: 'deny',
      approvalId: a.id,
      evidenceRef: msg,
    })
    throw new AppError('approval_invalid', msg)
  }

  if (a.status === 'consumed') {
    if (a.consumed_idempotency_key === input.idempotencyKey && a.requested_by === ctx.principalId)
      return { approval: a, replayed: true }
    return fail('Approval already consumed (replay rejected)', false)
  }
  if (a.status !== 'approved') return fail(`Approval is ${a.status}`, false)
  if (a.expires_at <= nowIso(ctx)) {
    await ctx.db
      .prepare("UPDATE approvals SET status='expired' WHERE id = ? AND status='approved'")
      .bind(a.id)
      .run()
    return fail('Approval expired', false)
  }
  if (
    a.venture_id !== input.ventureId ||
    a.action_type !== input.actionType ||
    a.target_id !== input.targetId
  ) {
    return fail('Approval scope mismatch (venture/action/target)', true)
  }
  if ((await hashPayload(input.payload ?? null)) !== a.payload_hash) {
    return fail('Payload changed after approval', true)
  }
  // Kill switches always win, even over a valid approval.
  const halted = await haltState(ctx, a.venture_id)
  if (halted.global || halted.venture) {
    await appendAudit(ctx, {
      ventureId: a.venture_id,
      action: 'approval.consume',
      targetType: 'approval',
      targetId: a.id,
      decision: 'deny',
      approvalId: a.id,
      evidenceRef: 'kill_switch',
    })
    throw new AppError('kill_switch_active', 'Execution halted by kill switch')
  }
  // Consume + audit atomically. The guard makes a concurrent double-consume fail the WHOLE batch, so a replay
  // can never produce a second "allow" audit row or a second execution grant.
  try {
    await commit(
      ctx,
      [
        guard(ctx.db, "EXISTS (SELECT 1 FROM approvals WHERE id = ? AND status = 'approved')", a.id),
        ctx.db
          .prepare(
            "UPDATE approvals SET status='consumed', consumed_at = ?, consumed_idempotency_key = ? WHERE id = ? AND status='approved'",
          )
          .bind(nowIso(ctx), input.idempotencyKey, a.id),
      ],
      {
        ventureId: a.venture_id,
        action: 'approval.consume',
        targetType: 'approval',
        targetId: a.id,
        decision: 'allow',
        approvalId: a.id,
        payload: { idempotencyKey: input.idempotencyKey },
      },
    )
  } catch (e) {
    if (e instanceof AppError && e.code === 'conflict')
      return fail('Approval already consumed (replay rejected)', false)
    throw e
  }
  return { approval: (await getApproval(ctx, a.id))!, replayed: false }
}

/* ------------------------------ Delegations ------------------------------ */

export const DelegationInput = z.object({
  ventureId: z.string().min(1),
  granteePrincipalId: z.string().min(1),
  actionType: z.string().min(1),
  maxCostUnits: z.number().int().min(0),
  maxUses: z.number().int().min(1).max(1000),
  expiresAt: z.string().datetime(),
})

/** Exact, bounded, expiring delegation. A4 and unknown actions can never be delegated. */
export async function createDelegation(ctx: Ctx, raw: unknown): Promise<{ id: string }> {
  requireFounder(ctx)
  const p = DelegationInput.safeParse(raw)
  if (!p.success)
    throw new AppError('validation_failed', 'Invalid delegation', { details: p.error.flatten() })
  const d = p.data
  const spec = ACTION_CATALOG[d.actionType]
  if (!spec) throw new AppError('validation_failed', 'Unknown actions cannot be delegated')
  if (spec.level === 'A4') throw new AppError('policy_denied', 'A4 actions cannot be delegated')
  if (d.expiresAt <= nowIso(ctx))
    throw new AppError('validation_failed', 'Delegation expiry must be in the future')
  await authorizeVenture(ctx, d.ventureId, 'venture:read')
  const g = await ctx.db
    .prepare('SELECT id FROM principals WHERE id = ? AND organization_id = ?')
    .bind(d.granteePrincipalId, ctx.orgId)
    .first()
  if (!g) throw new AppError('not_found', 'Grantee not found')
  const id = newId('dlg', ctx.clock())
  await commit(
    ctx,
    [
      ctx.db
        .prepare(
          'INSERT INTO delegations (id, organization_id, venture_id, grantee_principal_id, action_type, max_cost_units, max_uses, expires_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        )
        .bind(
          id,
          ctx.orgId,
          d.ventureId,
          d.granteePrincipalId,
          d.actionType,
          d.maxCostUnits,
          d.maxUses,
          d.expiresAt,
          ctx.principalId,
          nowIso(ctx),
        ),
    ],
    {
      ventureId: d.ventureId,
      action: 'delegation.create',
      targetType: 'delegation',
      targetId: id,
      decision: 'allow',
      payload: d,
    },
  )
  return { id }
}

export async function revokeDelegation(ctx: Ctx, id: string): Promise<void> {
  requireFounder(ctx)
  try {
    await commit(
      ctx,
      [
        guard(
          ctx.db,
          'EXISTS (SELECT 1 FROM delegations WHERE id = ? AND organization_id = ? AND revoked_at IS NULL)',
          id,
          ctx.orgId,
        ),
        ctx.db
          .prepare(
            'UPDATE delegations SET revoked_at = ? WHERE id = ? AND organization_id = ? AND revoked_at IS NULL',
          )
          .bind(nowIso(ctx), id, ctx.orgId),
      ],
      { action: 'delegation.revoke', targetType: 'delegation', targetId: id, decision: 'allow' },
    )
  } catch (e) {
    if (e instanceof AppError && e.code === 'conflict')
      throw new AppError('not_found', 'Delegation not found')
    throw e
  }
}

async function tryConsumeDelegation(ctx: Ctx, req: ActionRequestT): Promise<string | null> {
  const cand = await ctx.db
    .prepare(
      `SELECT id FROM delegations WHERE organization_id = ? AND venture_id = ? AND grantee_principal_id = ? AND action_type = ?
         AND revoked_at IS NULL AND expires_at > ? AND uses < max_uses AND max_cost_units >= ? ORDER BY created_at, id LIMIT 1`,
    )
    .bind(ctx.orgId, req.ventureId, ctx.principalId, req.actionType, nowIso(ctx), req.estimatedCostUnits ?? 0)
    .first<{ id: string }>()
  if (!cand) return null
  // Atomic guarded increment: concurrent callers cannot exceed max_uses.
  const r = await ctx.db
    .prepare(
      'UPDATE delegations SET uses = uses + 1 WHERE id = ? AND uses < max_uses AND revoked_at IS NULL AND expires_at > ?',
    )
    .bind(cand.id, nowIso(ctx))
    .run()
  return r.meta.changes === 1 ? cand.id : null
}

export interface GateResult {
  allowed: true
  via: 'policy' | 'founder' | 'approval' | 'delegation'
  decision: PolicyDecision
  approvalId?: string
  delegationId?: string
  replayed?: boolean
}

/**
 * Single choke point for ANY consequential execution path (runtime, tool broker, task engine).
 * Deny-by-default; every outcome is audited. Never delegates the decision to a model.
 */
export async function authorizeAction(
  ctx: Ctx,
  raw: unknown,
  opts: { approvalId?: string; idempotencyKey?: string } = {},
): Promise<GateResult> {
  const p = ActionRequest.safeParse(raw)
  if (!p.success)
    throw new AppError('validation_failed', 'Invalid action request', { details: p.error.flatten() })
  const req = p.data
  const decision = await evaluateForCtx(ctx, req)
  const audit = (d: 'allow' | 'deny' | 'approval_required', approvalId?: string, evidence?: string) =>
    appendAudit(ctx, {
      ventureId: req.ventureId,
      action: `gate.${req.actionType}`,
      targetType: req.targetType,
      targetId: req.targetId,
      decision: d,
      approvalId,
      payload: req.payload,
      evidenceRef: evidence,
    })

  if (decision.decision === 'deny' && decision.code === 'exceeds_authority_ceiling') {
    // An exact, unexpired founder delegation may lift the actor's ceiling for that one action (never A4, never past kill switches).
    const delegationId = await tryConsumeDelegation(ctx, req)
    if (delegationId) {
      await audit('allow', undefined, `delegation:${delegationId}`)
      return { allowed: true, via: 'delegation', decision, delegationId }
    }
  }
  if (decision.decision === 'deny') {
    await audit('deny', undefined, decision.code)
    throw new AppError(
      decision.code.startsWith('kill_switch')
        ? 'kill_switch_active'
        : decision.code === 'budget_exceeded'
          ? 'budget_exceeded'
          : 'policy_denied',
      decision.reasons.join('; '),
      { details: { code: decision.code } },
    )
  }
  if (decision.decision === 'allow') {
    await audit('allow', undefined, decision.code)
    return { allowed: true, via: decision.code === 'founder_authority' ? 'founder' : 'policy', decision }
  }
  // approval_required: exact delegation first, then an exact approved request.
  const delegationId = await tryConsumeDelegation(ctx, req)
  if (delegationId) {
    await audit('allow', undefined, `delegation:${delegationId}`)
    return { allowed: true, via: 'delegation', decision, delegationId }
  }
  if (opts.approvalId) {
    const c = await consumeApproval(ctx, {
      approvalId: opts.approvalId,
      ventureId: req.ventureId,
      actionType: req.actionType,
      targetId: req.targetId,
      payload: req.payload,
      idempotencyKey: opts.idempotencyKey ?? '',
    })
    return { allowed: true, via: 'approval', decision, approvalId: opts.approvalId, replayed: c.replayed }
  }
  await audit('approval_required')
  throw new AppError('approval_required', 'Founder approval required for this action', {
    details: { code: decision.code },
  })
}
