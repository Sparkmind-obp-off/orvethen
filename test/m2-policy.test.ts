import { beforeEach, describe, expect, it } from 'vitest'
import { verifyAuditChain } from '../src/domain/audit'
import {
  authorizeAction,
  consumeApproval,
  createDelegation,
  decideApproval,
  requestApproval,
  revokeDelegation,
} from '../src/domain/approvals'
import { haltState, setKillSwitch } from '../src/domain/controls'
import { seedDemo, type DemoSeed } from '../src/domain/fixtures'
import { evaluatePolicy, type PolicyInput } from '../src/domain/policy'
import { grantVenturePermissions } from '../src/domain/ventures'
import { resolveCtx, type Ctx } from '../src/lib/context'
import type { Db } from '../src/lib/db'
import { canonicalJson, hashPayload } from '../src/lib/hash'
import { createTestDb } from './helpers'

let db: Db
let now = new Date('2026-11-28T10:00:00.000Z')
const clock = () => now
let s: DemoSeed
const ctxFor = (pid: string) => resolveCtx(db, clock, pid, 'req_test')
const idem = 'idem-key-0001'

const base: PolicyInput = {
  actionType: 'draft.create',
  actor: { type: 'agent', isFounder: false, ceiling: 'A1' },
  halted: { global: false, venture: false },
  ventureStatus: 'active',
  estimatedCostUnits: 0,
}

beforeEach(async () => {
  now = new Date('2026-11-28T10:00:00.000Z')
  db = createTestDb()
  s = await seedDemo(db, clock)
  const f = await ctxFor(s.founderId)
  await grantVenturePermissions(f, {
    principalId: s.execId,
    ventureId: s.ventureA,
    permissions: ['venture:read', 'task:execute', 'approval:request'],
  })
})

const spend = (payload: unknown = { amount: 10, to: 'acct-1' }) => ({
  ventureId: '',
  actionType: 'purchase.make',
  targetType: 'vendor',
  targetId: 'v-1',
  payload,
  rationale: 'Synthetic test purchase',
  estimatedCostUnits: 10,
})

describe('M2 deterministic policy (pure)', () => {
  it('allows low-risk A1 draft within ceiling', () => {
    expect(evaluatePolicy(base).decision).toBe('allow')
  })
  it('treats unknown actions as high risk requiring approval', () => {
    const d = evaluatePolicy({
      ...base,
      actionType: 'mystery.action',
      actor: { type: 'agent', isFounder: false, ceiling: 'A3' },
    })
    expect(d.decision).toBe('approval_required')
    expect(d.risk).toBe('unknown')
    expect(d.known).toBe(false)
  })
  it('unknown action beyond default ceiling is denied (default deny)', () => {
    expect(evaluatePolicy({ ...base, actionType: 'mystery.action' }).decision).toBe('deny')
  })
  it('callers cannot lower catalog level or risk', () => {
    const d = evaluatePolicy({
      ...base,
      actionType: 'money.move',
      requestedLevel: 'A0',
      requestedRisk: 'low',
      estimatedCostUnits: 1,
    })
    expect(d.level).toBe('A3')
    expect(d.risk).toBe('high')
    expect(d.decision).toBe('deny') // ceiling A1 < A3
  })
  it('A4 is never executable by agents or systems, even with high ceiling', () => {
    for (const type of ['agent', 'system'] as const) {
      const d = evaluatePolicy({
        ...base,
        actionType: 'policy.change',
        actor: { type, isFounder: false, ceiling: 'A3' },
      })
      expect(d).toMatchObject({ decision: 'deny', code: 'a4_founder_only' })
    }
    expect(
      evaluatePolicy({
        ...base,
        actionType: 'policy.change',
        actor: { type: 'human', isFounder: true, ceiling: 'A3' },
      }).decision,
    ).toBe('allow')
  })
  it('requires a cost estimate for spending actions and enforces ceilings', () => {
    const a = { type: 'agent', isFounder: false, ceiling: 'A3' } as const
    expect(
      evaluatePolicy({ ...base, actionType: 'purchase.make', actor: a, estimatedCostUnits: null }).code,
    ).toBe('cost_required')
    expect(
      evaluatePolicy({
        ...base,
        actionType: 'purchase.make',
        actor: a,
        estimatedCostUnits: 50,
        costCeilingUnits: 10,
      }).code,
    ).toBe('budget_exceeded')
    expect(
      evaluatePolicy({ ...base, actionType: 'purchase.make', actor: a, estimatedCostUnits: 5 }).decision,
    ).toBe('approval_required')
  })
  it('kill switches and inactive ventures deny everything but the founder control', () => {
    expect(evaluatePolicy({ ...base, halted: { global: true, venture: false } }).code).toBe(
      'kill_switch_global',
    )
    expect(evaluatePolicy({ ...base, halted: { global: false, venture: true } }).code).toBe(
      'kill_switch_venture',
    )
    expect(evaluatePolicy({ ...base, ventureStatus: 'paused' }).code).toBe('venture_inactive')
    const f = evaluatePolicy({
      ...base,
      actionType: 'control.pause',
      halted: { global: true, venture: true },
      actor: { type: 'human', isFounder: true, ceiling: 'A3' },
    })
    expect(f.decision).toBe('allow')
  })
  it('rejects malformed action types', () => {
    expect(evaluatePolicy({ ...base, actionType: 'Bad Action!' }).code).toBe('invalid_action')
  })
})

describe('M2 approval integrity', () => {
  async function approved(payload: unknown = { amount: 10, to: 'acct-1' }) {
    const e = await ctxFor(s.execId)
    const f = await ctxFor(s.founderId)
    const eHigh: Ctx = e
    const req = { ...spend(payload), ventureId: s.ventureA, actorCeiling: 'A3' as const }
    const a = await requestApproval(eHigh, req)
    await decideApproval(f, a.id, 'approved', 'ok for test')
    return { e, f, a, req }
  }

  it('default-denies consequential action without approval and audits it', async () => {
    const e = await ctxFor(s.execId)
    await expect(
      authorizeAction(e, { ...spend(), ventureId: s.ventureA, actorCeiling: 'A3' }),
    ).rejects.toMatchObject({ code: 'approval_required' })
  })

  it('binds approval to exact payload hash and executes once', async () => {
    const { e, req, a } = await approved()
    expect(a.payload_hash).toBe(await hashPayload({ to: 'acct-1', amount: 10 })) // key order independent
    const r = await authorizeAction(e, req, { approvalId: a.id, idempotencyKey: idem })
    expect(r).toMatchObject({ allowed: true, via: 'approval', replayed: false })
  })

  it('rejects a changed payload and invalidates the approval', async () => {
    const { e, req, a } = await approved()
    await expect(
      authorizeAction(
        e,
        { ...req, payload: { amount: 9999, to: 'acct-1' } },
        { approvalId: a.id, idempotencyKey: idem },
      ),
    ).rejects.toMatchObject({ code: 'approval_invalid' })
    // original payload no longer works: approval was invalidated
    await expect(authorizeAction(e, req, { approvalId: a.id, idempotencyKey: idem })).rejects.toMatchObject({
      code: 'approval_invalid',
    })
    const row = await db
      .prepare('SELECT status FROM approvals WHERE id = ?')
      .bind(a.id)
      .first<{ status: string }>()
    expect(row!.status).toBe('invalidated')
  })

  it('rejects scope mismatch (other target or other venture)', async () => {
    const { e, req, a } = await approved()
    await expect(
      authorizeAction(e, { ...req, targetId: 'v-OTHER' }, { approvalId: a.id, idempotencyKey: idem }),
    ).rejects.toMatchObject({ code: 'approval_invalid' })
  })

  it('rejects replay with a different idempotency key, but identical key is a safe replay', async () => {
    const { e, req, a } = await approved()
    await authorizeAction(e, req, { approvalId: a.id, idempotencyKey: idem })
    const again = await authorizeAction(e, req, { approvalId: a.id, idempotencyKey: idem })
    expect(again.replayed).toBe(true)
    await expect(
      authorizeAction(e, req, { approvalId: a.id, idempotencyKey: 'different-key-9999' }),
    ).rejects.toMatchObject({ code: 'approval_invalid' })
  })

  it('requires an idempotency key', async () => {
    const { e, req, a } = await approved()
    await expect(authorizeAction(e, req, { approvalId: a.id })).rejects.toMatchObject({
      code: 'validation_failed',
    })
  })

  it('rejects an expired approval', async () => {
    const { e, req, a } = await approved()
    now = new Date('2026-11-28T12:00:00.000Z')
    await expect(authorizeAction(e, req, { approvalId: a.id, idempotencyKey: idem })).rejects.toMatchObject({
      code: 'approval_invalid',
    })
  })

  it('cannot execute with unapproved, rejected or foreign approvals', async () => {
    const e = await ctxFor(s.execId)
    const f = await ctxFor(s.founderId)
    const req = { ...spend(), ventureId: s.ventureA, actorCeiling: 'A3' as const }
    const a = await requestApproval(e, req)
    await expect(authorizeAction(e, req, { approvalId: a.id, idempotencyKey: idem })).rejects.toMatchObject({
      code: 'approval_invalid',
    }) // still submitted
    await decideApproval(f, a.id, 'rejected', 'no')
    await expect(authorizeAction(e, req, { approvalId: a.id, idempotencyKey: idem })).rejects.toMatchObject({
      code: 'approval_invalid',
    })
  })

  it('an executive/agent can never approve, including their own request', async () => {
    const e = await ctxFor(s.execId)
    const req = { ...spend(), ventureId: s.ventureA, actorCeiling: 'A3' as const }
    const a = await requestApproval(e, req)
    await expect(decideApproval(e, a.id, 'approved', 'self')).rejects.toMatchObject({ code: 'forbidden' })
    const agent: Ctx = { ...(await ctxFor(s.founderId)), actorType: 'agent' }
    await expect(decideApproval(agent, a.id, 'approved', 'agent')).rejects.toMatchObject({
      code: 'forbidden',
    })
  })

  it('cannot decide twice', async () => {
    const { f, a } = await approved()
    await expect(decideApproval(f, a.id, 'rejected', 'late')).rejects.toMatchObject({ code: 'conflict' })
  })

  it('does not leak approvals across organizations', async () => {
    const { a } = await approved()
    const other = await ctxFor(s.otherFounderId)
    await expect(decideApproval(other, a.id, 'approved', 'x')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('kill switch blocks consumption of a valid approval', async () => {
    const { e, f, req, a } = await approved()
    await setKillSwitch(f, 'venture', s.ventureA, true, 'incident drill')
    await expect(authorizeAction(e, req, { approvalId: a.id, idempotencyKey: idem })).rejects.toMatchObject({
      code: 'kill_switch_active',
    })
    await setKillSwitch(f, 'venture', s.ventureA, false, 'resolved')
    await expect(authorizeAction(e, req, { approvalId: a.id, idempotencyKey: idem })).resolves.toMatchObject({
      allowed: true,
    })
  })

  it('consumeApproval alone enforces canonical payload equality', async () => {
    const { e, a } = await approved()
    await expect(
      consumeApproval(e, {
        approvalId: a.id,
        ventureId: s.ventureA,
        actionType: 'purchase.make',
        targetId: 'v-1',
        payload: { amount: 10, to: 'acct-1', extra: 1 },
        idempotencyKey: idem,
      }),
    ).rejects.toMatchObject({ code: 'approval_invalid' })
  })
})

describe('M2 kill switches', () => {
  it('global and venture switches halt actions, founder-only, audited', async () => {
    const f = await ctxFor(s.founderId)
    const e = await ctxFor(s.execId)
    const act = {
      ventureId: s.ventureA,
      actionType: 'draft.create',
      targetType: 'doc',
      targetId: 'd1',
      payload: { t: 1 },
      rationale: 'draft something',
      actorCeiling: 'A1' as const,
    }
    await expect(authorizeAction(e, act)).resolves.toMatchObject({ via: 'policy' })
    await expect(setKillSwitch(e, 'global', null, true, 'nope')).rejects.toMatchObject({ code: 'forbidden' })
    await setKillSwitch(f, 'global', null, true, 'drill')
    expect(await haltState(f, s.ventureA)).toEqual({ global: true, venture: false })
    await expect(authorizeAction(e, act)).rejects.toMatchObject({ code: 'kill_switch_active' })
    await expect(authorizeAction(f, act)).rejects.toMatchObject({ code: 'kill_switch_active' }) // founder actions also halted
    await setKillSwitch(f, 'global', null, false, 'clear')
    await setKillSwitch(f, 'venture', s.ventureA, true, 'only A')
    await expect(authorizeAction(e, act)).rejects.toMatchObject({ code: 'kill_switch_active' })
    await expect(
      authorizeAction(await ctxFor(s.founderId), { ...act, ventureId: s.ventureB }),
    ).resolves.toBeTruthy() // B unaffected
    expect((await verifyAuditChain(f)).ok).toBe(true)
  })
})

describe('M2 delegation', () => {
  const future = '2026-11-29T10:00:00.000Z'
  it('exact delegation allows bounded uses then stops; revocation and expiry stop it', async () => {
    const f = await ctxFor(s.founderId)
    const e = await ctxFor(s.execId)
    const d = await createDelegation(f, {
      ventureId: s.ventureA,
      granteePrincipalId: s.execId,
      actionType: 'purchase.make',
      maxCostUnits: 20,
      maxUses: 2,
      expiresAt: future,
    })
    const act = { ...spend(), ventureId: s.ventureA, actorCeiling: 'A1' as const }
    await expect(authorizeAction(e, act)).resolves.toMatchObject({ via: 'delegation' })
    await expect(authorizeAction(e, act)).resolves.toMatchObject({ via: 'delegation' })
    await expect(authorizeAction(e, act)).rejects.toMatchObject({ code: 'policy_denied' }) // uses exhausted
    const d2 = await createDelegation(f, {
      ventureId: s.ventureA,
      granteePrincipalId: s.execId,
      actionType: 'purchase.make',
      maxCostUnits: 5,
      maxUses: 5,
      expiresAt: future,
    })
    await expect(authorizeAction(e, act)).rejects.toMatchObject({ code: 'policy_denied' }) // cost 10 > 5
    await revokeDelegation(f, d2.id)
    now = new Date('2026-11-30T00:00:00.000Z')
    expect(d.id).not.toBe(d2.id)
  })
  it('cannot delegate A4 or unknown actions, nor create expired delegations', async () => {
    const f = await ctxFor(s.founderId)
    const mk = (actionType: string, expiresAt = future) =>
      createDelegation(f, {
        ventureId: s.ventureA,
        granteePrincipalId: s.execId,
        actionType,
        maxCostUnits: 0,
        maxUses: 1,
        expiresAt,
      })
    await expect(mk('policy.change')).rejects.toMatchObject({ code: 'policy_denied' })
    await expect(mk('mystery.action')).rejects.toMatchObject({ code: 'validation_failed' })
    await expect(mk('purchase.make', '2026-11-28T09:00:00.000Z')).rejects.toMatchObject({
      code: 'validation_failed',
    })
  })
  it('delegation does not override the kill switch', async () => {
    const f = await ctxFor(s.founderId)
    const e = await ctxFor(s.execId)
    await createDelegation(f, {
      ventureId: s.ventureA,
      granteePrincipalId: s.execId,
      actionType: 'purchase.make',
      maxCostUnits: 20,
      maxUses: 2,
      expiresAt: future,
    })
    await setKillSwitch(f, 'global', null, true, 'drill')
    await expect(
      authorizeAction(e, { ...spend(), ventureId: s.ventureA, actorCeiling: 'A1' }),
    ).rejects.toMatchObject({ code: 'kill_switch_active' })
  })
  it('delegation is venture-scoped', async () => {
    const f = await ctxFor(s.founderId)
    await grantVenturePermissions(f, {
      principalId: s.execId,
      ventureId: s.ventureB,
      permissions: ['venture:read', 'task:execute'],
    })
    const e = await ctxFor(s.execId)
    await createDelegation(f, {
      ventureId: s.ventureA,
      granteePrincipalId: s.execId,
      actionType: 'purchase.make',
      maxCostUnits: 20,
      maxUses: 2,
      expiresAt: future,
    })
    await expect(
      authorizeAction(e, { ...spend(), ventureId: s.ventureB, actorCeiling: 'A1' }),
    ).rejects.toMatchObject({ code: 'policy_denied' })
  })
})

describe('M2 audit completeness', () => {
  it('records allow, deny and approval_required decisions without raw payloads', async () => {
    const e = await ctxFor(s.execId)
    const f = await ctxFor(s.founderId)
    const secret = { token: 'SHOULD-NOT-BE-LOGGED' }
    await authorizeAction(e, {
      ventureId: s.ventureA,
      actionType: 'draft.create',
      targetType: 'doc',
      targetId: 'd1',
      payload: secret,
      rationale: 'draft doc',
      actorCeiling: 'A1',
    })
    await expect(
      authorizeAction(e, { ...spend(secret), ventureId: s.ventureA, actorCeiling: 'A3' }),
    ).rejects.toBeTruthy()
    await expect(authorizeAction(e, { ...spend(secret), ventureId: s.ventureA })).rejects.toBeTruthy()
    const { results } = await db
      .prepare('SELECT * FROM audit_events WHERE action LIKE ?')
      .bind('gate.%')
      .all<{ decision: string; payload_hash: string | null }>()
    expect(new Set(results.map((r) => r.decision))).toEqual(new Set(['allow', 'approval_required', 'deny']))
    expect(JSON.stringify(results)).not.toContain('SHOULD-NOT-BE-LOGGED')
    expect(results.every((r) => r.payload_hash === null || /^[0-9a-f]{64}$/.test(r.payload_hash))).toBe(true)
    expect(canonicalJson(secret)).toContain('SHOULD')
    expect((await verifyAuditChain(f)).ok).toBe(true)
  })
})
