import { beforeEach, describe, expect, it } from 'vitest'
import { decideApproval, requestApproval } from '../src/domain/approvals'
import { verifyAuditChain } from '../src/domain/audit'
import { setKillSwitch } from '../src/domain/controls'
import { seedDemo, type DemoSeed } from '../src/domain/fixtures'
import {
  TRANSITIONS,
  addDependency,
  backoffMs,
  cancel,
  canTransition,
  createTask,
  dispatch,
  listTasks,
  markReady,
  reconcile,
  recoverStale,
  reportFailure,
  resumeWithApproval,
  review,
  start,
  submitResult,
  validate,
  getTask,
  type TaskStatus,
} from '../src/domain/tasks'
import { grantVenturePermissions } from '../src/domain/ventures'
import { resolveCtx } from '../src/lib/context'
import type { Db } from '../src/lib/db'
import { createTestDb } from './helpers'

let db: Db
let now = new Date('2026-11-28T10:00:00.000Z')
const clock = () => now
const advance = (ms: number) => {
  now = new Date(now.getTime() + ms)
}
let s: DemoSeed
const ctxFor = (pid: string) => resolveCtx(db, clock, pid, 'req_test')
let n = 0
const mk = (over: Record<string, unknown> = {}) => ({
  ventureId: s.ventureA,
  title: 'Synthetic task',
  goal: 'Do a synthetic thing',
  idempotencyKey: `idem-task-${++n}-${Math.random()}`,
  ...over,
})
const perms = ['venture:read', 'task:read', 'task:create', 'task:execute', 'approval:request'] as const

beforeEach(async () => {
  now = new Date('2026-11-28T10:00:00.000Z')
  db = createTestDb()
  s = await seedDemo(db, clock)
  const f = await ctxFor(s.founderId)
  await grantVenturePermissions(f, { principalId: s.execId, ventureId: s.ventureA, permissions: [...perms] })
  await grantVenturePermissions(f, {
    principalId: s.auditorId,
    ventureId: s.ventureA,
    permissions: [...perms],
  })
})

async function queued(over: Record<string, unknown> = {}) {
  const f = await ctxFor(s.founderId)
  const { task } = await createTask(f, mk(over))
  await markReady(f, task.id)
  const t = await dispatch(f, task.id)
  return { f, task: t }
}

describe('M3 lifecycle', () => {
  it('state table forbids draft -> running and terminal exits', () => {
    expect(canTransition('draft', 'running')).toBe(false)
    expect(canTransition('draft', 'queued')).toBe(false)
    for (const t of ['succeeded', 'failed', 'cancelled'] as TaskStatus[]) expect(TRANSITIONS[t]).toEqual([])
  })

  it('happy path draft -> succeeded with audit chain intact', async () => {
    const { f, task } = await queued()
    expect(task.status).toBe('queued')
    const { task: r } = await start(f, task.id, 'delivery-1')
    expect(r.status).toBe('running')
    expect(r.attempts).toBe(1)
    const v = await submitResult(f, task.id, 'delivery-1', { ok: true })
    expect(v.status).toBe('validating')
    const done = await validate(f, task.id, true)
    expect(done.status).toBe('succeeded')
    expect((await verifyAuditChain(f)).ok).toBe(true)
  })

  it('cannot start a draft or ready task and cannot skip dispatch', async () => {
    const f = await ctxFor(s.founderId)
    const { task } = await createTask(f, mk())
    await expect(start(f, task.id, 'delivery-1')).rejects.toMatchObject({ code: 'invalid_transition' })
    await markReady(f, task.id)
    await expect(start(f, task.id, 'delivery-1')).rejects.toMatchObject({ code: 'invalid_transition' })
    await expect(markReady(f, task.id)).rejects.toMatchObject({ code: 'invalid_transition' })
  })

  it('orders the board by priority then age', async () => {
    const f = await ctxFor(s.founderId)
    await createTask(f, mk({ title: 'low', priority: 'low' }))
    advance(1000)
    await createTask(f, mk({ title: 'urgent', priority: 'urgent' }))
    advance(1000)
    await createTask(f, mk({ title: 'normal-a', priority: 'normal' }))
    expect((await listTasks(f, s.ventureA)).map((t) => t.title)).toEqual(['urgent', 'normal-a', 'low'])
  })

  it('rejects past deadlines and invalid input', async () => {
    const f = await ctxFor(s.founderId)
    await expect(createTask(f, mk({ deadlineAt: '2026-11-28T09:00:00.000Z' }))).rejects.toMatchObject({
      code: 'validation_failed',
    })
    await expect(createTask(f, mk({ title: '' }))).rejects.toMatchObject({ code: 'validation_failed' })
  })
})

describe('M3 idempotency and duplicate delivery', () => {
  it('create with the same key and body replays; a different body conflicts', async () => {
    const f = await ctxFor(s.founderId)
    const body = mk({ idempotencyKey: 'stable-key-12345' })
    const a = await createTask(f, body)
    const b = await createTask(f, body)
    expect(b.replayed).toBe(true)
    expect(b.task.id).toBe(a.task.id)
    await expect(createTask(f, { ...body, goal: 'A different goal here' })).rejects.toMatchObject({
      code: 'conflict',
    })
    expect((await listTasks(f, s.ventureA)).length).toBe(1)
  })

  it('duplicate start delivery replays; a second delivery id conflicts', async () => {
    const { f, task } = await queued()
    await start(f, task.id, 'delivery-A')
    const dup = await start(f, task.id, 'delivery-A')
    expect(dup.replayed).toBe(true)
    expect((await getTask(f, task.id)).attempts).toBe(1)
    await expect(start(f, task.id, 'delivery-B')).rejects.toMatchObject({ code: 'conflict' })
  })

  it('duplicate result submission is idempotent; non-owner is rejected', async () => {
    const { f, task } = await queued()
    await start(f, task.id, 'delivery-A')
    await expect(submitResult(f, task.id, 'delivery-X', { v: 1 })).rejects.toMatchObject({
      code: 'forbidden',
    })
    await submitResult(f, task.id, 'delivery-A', { v: 1 })
    const again = await submitResult(f, task.id, 'delivery-A', { v: 1 })
    expect(again.status).toBe('validating')
    await expect(submitResult(f, task.id, 'delivery-A', { v: 2 })).rejects.toMatchObject({
      code: 'invalid_transition',
    })
  })

  it('concurrent dispatch is safe: exactly one wins (optimistic versioning)', async () => {
    const f = await ctxFor(s.founderId)
    const { task } = await createTask(f, mk())
    await markReady(f, task.id)
    const r = await Promise.allSettled([dispatch(f, task.id), dispatch(f, task.id)])
    expect(r.filter((x) => x.status === 'fulfilled').length).toBe(1)
    expect((await getTask(f, task.id)).status).toBe('queued')
  })
})

describe('M3 retries and backoff', () => {
  it('retries with exponential backoff then exhausts to failed', async () => {
    const { f, task } = await queued({ maxAttempts: 2 })
    await start(f, task.id, 'dlv-1')
    const r1 = await reportFailure(f, task.id, 'dlv-1', 'timeout', { retryable: true })
    expect(r1.status).toBe('queued')
    expect(r1.next_attempt_at).toBe(new Date(now.getTime() + backoffMs(1)).toISOString())
    await expect(start(f, task.id, 'dlv-2')).rejects.toMatchObject({ code: 'conflict', retryable: true }) // backoff not elapsed
    advance(backoffMs(1) + 1)
    await start(f, task.id, 'dlv-2')
    const r2 = await reportFailure(f, task.id, 'dlv-2', 'timeout again', { retryable: true })
    expect(r2.status).toBe('failed')
    expect(r2.last_error).toContain('retries_exhausted')
    expect(r2.attempts).toBe(2)
  })

  it('non-retryable failure fails immediately and keeps the typed error', async () => {
    const { f, task } = await queued()
    await start(f, task.id, 'dlv-1')
    const r = await reportFailure(f, task.id, 'dlv-1', 'bad input', { retryable: false })
    expect(r).toMatchObject({ status: 'failed', last_error: 'bad input' })
  })

  it('backoff grows and is capped', () => {
    expect(backoffMs(1)).toBe(30_000)
    expect(backoffMs(2)).toBe(60_000)
    expect(backoffMs(30)).toBe(30 * 60_000)
  })
})

describe('M3 cancellation', () => {
  it('cancels queued work and refuses to cancel terminal work', async () => {
    const { f, task } = await queued()
    const c = await cancel(f, task.id, 'no longer needed')
    expect(c.status).toBe('cancelled')
    await expect(cancel(f, task.id, 'again')).rejects.toMatchObject({ code: 'invalid_transition' })
    await expect(start(f, task.id, 'dlv-1')).rejects.toMatchObject({ code: 'invalid_transition' })
  })

  it('cancelling a running task discloses that side effects are NOT rolled back', async () => {
    const { f, task } = await queued()
    await start(f, task.id, 'dlv-1')
    const c = await cancel(f, task.id, 'abort')
    expect(c.status).toBe('cancelled')
    expect(c.cancel_note).toContain('NOT rolled back')
    await expect(submitResult(f, task.id, 'dlv-1', {})).rejects.toMatchObject({ code: 'invalid_transition' })
  })

  it('cascade cancels dependents', async () => {
    const f = await ctxFor(s.founderId)
    const { task: a } = await createTask(f, mk())
    const { task: b } = await createTask(f, mk({ dependsOn: [a.id] }))
    const { task: c } = await createTask(f, mk({ dependsOn: [b.id] }))
    await cancel(f, a.id, 'root cancelled', true)
    expect((await getTask(f, b.id)).status).toBe('cancelled')
    expect((await getTask(f, c.id)).status).toBe('cancelled')
  })
})

describe('M3 dependencies and partial failure', () => {
  it('blocks dispatch until dependencies succeed', async () => {
    const f = await ctxFor(s.founderId)
    const { task: a } = await createTask(f, mk())
    const { task: b } = await createTask(f, mk({ dependsOn: [a.id] }))
    await markReady(f, b.id)
    await expect(dispatch(f, b.id)).rejects.toMatchObject({ code: 'conflict' })
    expect((await getTask(f, b.id)).status).toBe('ready') // unchanged, not stuck mid-state
    await markReady(f, a.id)
    await dispatch(f, a.id)
    await start(f, a.id, 'dlv-a')
    await submitResult(f, a.id, 'dlv-a', { ok: 1 })
    await validate(f, a.id, true)
    expect((await dispatch(f, b.id)).status).toBe('queued')
  })

  it('a failed dependency fails the dependent instead of hanging', async () => {
    const f = await ctxFor(s.founderId)
    const { task: a } = await createTask(f, mk())
    const { task: b } = await createTask(f, mk({ dependsOn: [a.id] }))
    await markReady(f, a.id)
    await dispatch(f, a.id)
    await start(f, a.id, 'dlv-a')
    await reportFailure(f, a.id, 'dlv-a', 'boom', { retryable: false })
    await markReady(f, b.id)
    const out = await dispatch(f, b.id)
    expect(out.status).toBe('failed')
    expect(out.last_error).toContain('dependency_failed')
  })

  it('detects dependency cycles, self-dependency and cross-venture dependencies', async () => {
    const f = await ctxFor(s.founderId)
    const { task: a } = await createTask(f, mk())
    const { task: b } = await createTask(f, mk({ dependsOn: [a.id] }))
    await expect(addDependency(f, a.id, b.id)).rejects.toMatchObject({ code: 'validation_failed' })
    await expect(addDependency(f, a.id, a.id)).rejects.toMatchObject({ code: 'validation_failed' })
    const { task: other } = await createTask(f, mk({ ventureId: s.ventureB }))
    await expect(createTask(f, mk({ dependsOn: [other.id] }))).rejects.toMatchObject({
      code: 'validation_failed',
    })
  })
})

describe('M3 approval gating', () => {
  const spendTask = (over: Record<string, unknown> = {}) =>
    mk({ actionType: 'purchase.make', payload: { amount: 5 }, estimatedCostUnits: 5, ...over })

  it('executive with default ceiling is denied: task fails, never silently runs', async () => {
    const e = await ctxFor(s.execId)
    const { task } = await createTask(e, spendTask())
    await markReady(e, task.id)
    const out = await dispatch(e, task.id)
    expect(out.status).toBe('failed')
    expect(out.last_error).toContain('policy_denied')
  })

  it('consequential task waits for approval, then runs only with the exact approval, once', async () => {
    const f = await ctxFor(s.founderId)
    const e = await ctxFor(s.execId)
    const { task } = await createTask(e, spendTask())
    expect(task.requires_review).toBe(1)
    await markReady(e, task.id)
    const waiting = await dispatch(e, task.id, { ceiling: 'A3' })
    expect(waiting.status).toBe('awaiting_approval')
    await expect(start(e, task.id, 'dlv-1')).rejects.toMatchObject({ code: 'invalid_transition' })
    const apr = await requestApproval(e, {
      ventureId: s.ventureA,
      actionType: 'purchase.make',
      targetType: 'task',
      targetId: task.id,
      payload: { amount: 5 },
      rationale: 'Approve synthetic purchase',
      estimatedCostUnits: 5,
      actorCeiling: 'A3',
    })
    await expect(
      resumeWithApproval(e, task.id, apr.id, 'idem-key-0001', { ceiling: 'A3' }),
    ).rejects.toMatchObject({ code: 'approval_invalid' }) // not yet decided
    await decideApproval(f, apr.id, 'approved', 'ok')
    const q = await resumeWithApproval(e, task.id, apr.id, 'idem-key-0001', { ceiling: 'A3' })
    expect(q).toMatchObject({ status: 'queued', approval_id: apr.id })
  })

  it('approval for a different payload cannot release the task', async () => {
    const f = await ctxFor(s.founderId)
    const e = await ctxFor(s.execId)
    const { task } = await createTask(e, spendTask())
    await markReady(e, task.id)
    await dispatch(e, task.id, { ceiling: 'A3' })
    const apr = await requestApproval(e, {
      ventureId: s.ventureA,
      actionType: 'purchase.make',
      targetType: 'task',
      targetId: task.id,
      payload: { amount: 1 },
      rationale: 'Approve a smaller purchase',
      estimatedCostUnits: 5,
      actorCeiling: 'A3',
    })
    await decideApproval(f, apr.id, 'approved', 'ok')
    await expect(
      resumeWithApproval(e, task.id, apr.id, 'idem-key-0002', { ceiling: 'A3' }),
    ).rejects.toMatchObject({ code: 'approval_invalid' })
    expect((await getTask(e, task.id)).status).toBe('awaiting_approval')
  })

  it('founder acting directly is audited as founder authority and may queue', async () => {
    const f = await ctxFor(s.founderId)
    const { task } = await createTask(f, mk({ actionType: 'mystery.action', payload: { x: 1 } }))
    await markReady(f, task.id)
    expect((await dispatch(f, task.id)).status).toBe('queued')
    const row = await db
      .prepare("SELECT evidence_ref FROM audit_events WHERE action = 'gate.mystery.action'")
      .first<{ evidence_ref: string }>()
    expect(row!.evidence_ref).toBe('founder_authority')
  })

  it('resumeWithApproval rejects when task is not awaiting approval', async () => {
    const f = await ctxFor(s.founderId)
    const { task } = await createTask(f, mk())
    await expect(resumeWithApproval(f, task.id, 'apr_x', 'idem-key-12345')).rejects.toMatchObject({
      code: 'invalid_transition',
    })
  })
})

describe('M3 review and separation of duties', () => {
  it('high-risk work requires an independent reviewer', async () => {
    const f = await ctxFor(s.founderId)
    const { task } = await createTask(f, mk({ requiresReview: true }))
    await markReady(f, task.id)
    await dispatch(f, task.id)
    const aud = await ctxFor(s.auditorId)
    await start(aud, task.id, 'dlv-1')
    await submitResult(aud, task.id, 'dlv-1', { r: 1 })
    expect((await validate(aud, task.id, true)).status).toBe('in_review')
    await expect(review(aud, task.id, true)).rejects.toMatchObject({ code: 'policy_denied' }) // preparer cannot review
    const e = await ctxFor(s.execId)
    await expect(review(f, task.id, true)).rejects.toMatchObject({ code: 'policy_denied' }) // creator cannot review
    expect((await review(e, task.id, true)).status).toBe('succeeded')
  })

  it('reviewer rejection fails the task with evidence', async () => {
    const f = await ctxFor(s.founderId)
    const { task } = await createTask(f, mk({ requiresReview: true }))
    await markReady(f, task.id)
    await dispatch(f, task.id)
    const aud = await ctxFor(s.auditorId)
    await start(aud, task.id, 'dlv-1')
    await submitResult(aud, task.id, 'dlv-1', { r: 1 })
    await validate(aud, task.id, true)
    const e = await ctxFor(s.execId)
    const out = await review(e, task.id, false, 'quality too low')
    expect(out).toMatchObject({ status: 'failed' })
    expect(out.last_error).toContain('review_rejected')
  })
})

describe('M3 recovery', () => {
  it('stale lease becomes reconciliation_required, never a silent retry', async () => {
    const { f, task } = await queued()
    await start(f, task.id, 'dlv-1')
    advance(10 * 60_000)
    await expect(submitResult(f, task.id, 'dlv-1', { late: 1 })).rejects.toMatchObject({ code: 'conflict' })
    const out = await recoverStale(f, s.ventureA)
    expect(out.reconciled).toEqual([task.id])
    const t = await getTask(f, task.id)
    expect(t.status).toBe('reconciliation_required')
    expect(t.last_error).toContain('lease_expired')
    await expect(reconcile(f, task.id, 'retry', '')).rejects.toMatchObject({ code: 'validation_failed' })
    expect((await reconcile(f, task.id, 'retry', 'verified no remote effect')).status).toBe('queued')
  })

  it('unknown outcome failure requires reconciliation; can be resolved to succeeded with evidence', async () => {
    const { f, task } = await queued()
    await start(f, task.id, 'dlv-1')
    const u = await reportFailure(f, task.id, 'dlv-1', 'connection reset after send', {
      retryable: true,
      outcomeUnknown: true,
    })
    expect(u.status).toBe('reconciliation_required')
    expect((await reconcile(f, task.id, 'succeeded', 'confirmed in provider console')).status).toBe(
      'succeeded',
    )
  })

  it('overdue queued work fails with deadline_exceeded and start refuses expired deadlines', async () => {
    const { f, task } = await queued({ deadlineAt: '2026-11-28T10:30:00.000Z' })
    advance(60 * 60_000)
    expect((await start(f, task.id, 'dlv-1')).task.status).toBe('failed')
    const { task: t2 } = await queued({ deadlineAt: '2026-11-28T11:30:00.000Z' })
    advance(2 * 60 * 60_000)
    const out = await recoverStale(f, s.ventureA)
    expect(out.expired).toContain(t2.id)
  })

  it('kill switch blocks dispatch and start', async () => {
    const { f, task } = await queued()
    await setKillSwitch(f, 'venture', s.ventureA, true, 'drill')
    await expect(start(f, task.id, 'dlv-1')).rejects.toMatchObject({ code: 'kill_switch_active' })
    const { task: t2 } = await createTask(f, mk())
    await markReady(f, t2.id)
    await expect(dispatch(f, t2.id)).rejects.toMatchObject({ code: 'kill_switch_active' })
  })
})

describe('M3 tenant isolation on tasks', () => {
  it('denies cross-venture and cross-org task access and listing', async () => {
    const f = await ctxFor(s.founderId)
    const { task: b } = await createTask(f, mk({ ventureId: s.ventureB }))
    const e = await ctxFor(s.execId) // granted on A only
    await expect(getTask(e, b.id)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(listTasks(e, s.ventureB)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(createTask(e, mk({ ventureId: s.ventureB }))).rejects.toMatchObject({ code: 'forbidden' })
    await expect(cancel(e, b.id, 'idor')).rejects.toMatchObject({ code: 'forbidden' })
    const other = await ctxFor(s.otherFounderId)
    await expect(getTask(other, b.id)).rejects.toMatchObject({ code: 'not_found' })
  })
  it('member without grants cannot create or read', async () => {
    const m = await ctxFor(s.memberId)
    await expect(createTask(m, mk())).rejects.toMatchObject({ code: 'forbidden' })
  })
})
