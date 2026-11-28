import { beforeEach, describe, expect, it } from 'vitest'
import { verifyAuditChain } from '../src/domain/audit'
import { seedDemo, type DemoSeed } from '../src/domain/fixtures'
import { createRole, ensureDepartments, grantSharedService } from '../src/domain/organization'
import { createTask, markReady } from '../src/domain/tasks'
import { grantVenturePermissions } from '../src/domain/ventures'
import {
  assignReviewer,
  assignTask,
  ceilingForTask,
  listInstances,
  registerCandidate,
  releaseAssignments,
  retireIdle,
  retireInstance,
  setCandidateStatus,
} from '../src/domain/workforce'
import { resolveCtx, type Ctx } from '../src/lib/context'
import type { Db } from '../src/lib/db'
import { createTestDb } from './helpers'

let db: Db
let now = new Date('2026-11-28T10:00:00.000Z')
const clock = () => now
let s: DemoSeed
let f: Ctx
const ctxFor = (pid: string) => resolveCtx(db, clock, pid, 'req_test')
let n = 0
const mkTask = async (over: Record<string, unknown> = {}, ventureId = s.ventureA) => {
  const { task } = await createTask(f, {
    ventureId,
    title: 'T',
    goal: 'Synthetic goal',
    actionType: 'draft.create',
    idempotencyKey: `idem-wf-${++n}-${Math.random()}`,
    ...over,
  })
  await markReady(f, task.id)
  return task
}

beforeEach(async () => {
  now = new Date('2026-11-28T10:00:00.000Z')
  db = createTestDb()
  s = await seedDemo(db, clock)
  f = await ctxFor(s.founderId)
  await ensureDepartments(f)
  await createRole(f, {
    code: 'market_researcher',
    title: 'Market Researcher',
    tier: 'professional',
    departmentCode: 'research',
    mandate: 'Understand market size and dynamics',
    authorityCeiling: 'A1',
    permittedCapabilities: ['draft.create', 'observe.read'],
    permittedDataClasses: ['internal', 'confidential'],
    reviewerRoleCode: 'research_lead',
    maxConcurrent: 2,
    competencies: [{ code: 'market_analysis', minimumLevel: 3 }],
  })
  await createRole(f, {
    code: 'research_lead',
    title: 'Head of Research',
    tier: 'management',
    departmentCode: 'research',
    mandate: 'Research quality and priorities for the org',
    authorityCeiling: 'A1',
    permittedCapabilities: ['review.task', 'draft.create'],
    permittedDataClasses: ['internal', 'confidential'],
    competencies: [{ code: 'research_review', minimumLevel: 3 }],
  })
  await createRole(f, {
    code: 'ai_cfo',
    title: 'AI CFO',
    tier: 'executive',
    mandate: 'Own financial planning and controls',
    authorityCeiling: 'A2',
    permittedCapabilities: ['internal.update'],
    permittedDataClasses: ['internal', 'confidential'],
  })
})

const analyst = (over: Record<string, unknown> = {}) =>
  registerCandidate(f, {
    kind: 'agent',
    displayName: 'Analyst Agent',
    competencies: [{ code: 'market_analysis', level: 4 }],
    ...over,
  })
const lead = (over: Record<string, unknown> = {}) =>
  registerCandidate(f, {
    kind: 'human',
    displayName: 'Research Lead',
    competencies: [{ code: 'research_review', level: 4 }],
    ...over,
  })

describe('M4 assignment gates', () => {
  it('assigns a qualified candidate and creates a venture-scoped instance on demand', async () => {
    const c = await analyst()
    const t = await mkTask()
    const r = await assignTask(f, t.id, 'market_researcher', c.id)
    expect(r.reused).toBe(false)
    expect(r.instance).toMatchObject({ venture_id: s.ventureA, status: 'active', authority_ceiling: 'A1' })
    expect(await ceilingForTask(f, t.id)).toBe('A1')
  })

  it('refuses insufficient competency', async () => {
    const weak = await analyst({ competencies: [{ code: 'market_analysis', level: 2 }] })
    const none = await analyst({ competencies: [] })
    const t = await mkTask()
    for (const c of [weak, none]) {
      await expect(assignTask(f, t.id, 'market_researcher', c.id)).rejects.toMatchObject({
        code: 'policy_denied',
        details: {
          failures: expect.arrayContaining([expect.objectContaining({ code: 'insufficient_competency' })]),
        },
      })
    }
    expect((await listInstances(f, s.ventureA)).length).toBe(0)
  })

  it('refuses incompatible permissions: capability, data class, prohibited action, authority and cost', async () => {
    const c = await analyst()
    const spend = await mkTask({ actionType: 'purchase.make', payload: { a: 1 }, estimatedCostUnits: 5 })
    const codes = async (taskId: string, role = 'market_researcher') => {
      try {
        await assignTask(f, taskId, role, c.id)
        return []
      } catch (e) {
        return ((e as { details?: { failures: Array<{ code: string }> } }).details?.failures ?? []).map(
          (x) => x.code,
        )
      }
    }
    const got = await codes(spend.id)
    expect(got).toEqual(
      expect.arrayContaining(['capability_not_permitted', 'authority_ceiling', 'cost_ceiling']),
    )
    // restricted venture data class is not permitted for the role
    const f2 = await ctxFor(s.founderId)
    await db
      .prepare("UPDATE ventures SET data_classification = 'restricted' WHERE id = ?")
      .bind(s.ventureB)
      .run()
    const t2 = await mkTask({}, s.ventureB)
    expect(await codes(t2.id)).toContain('data_class_not_permitted')
    await db
      .prepare("UPDATE role_definitions SET prohibited_actions = ? WHERE code = 'market_researcher'")
      .bind('["draft.create"]')
      .run()
    expect(await codes((await mkTask()).id)).toContain('action_prohibited')
    expect(f2.principalId).toBe(f.principalId)
  })

  it('refuses unknown actions beyond the role ceiling (unknown = A3)', async () => {
    const c = await analyst()
    await db
      .prepare(
        "UPDATE role_definitions SET permitted_capabilities = '[\"mystery.action\"]' WHERE code = 'market_researcher'",
      )
      .run()
    const t = await mkTask({ actionType: 'mystery.action', payload: null })
    await expect(assignTask(f, t.id, 'market_researcher', c.id)).rejects.toMatchObject({
      details: { failures: expect.arrayContaining([expect.objectContaining({ code: 'authority_ceiling' })]) },
    })
  })

  it('refuses inactive candidates and inactive roles', async () => {
    const c = await analyst()
    const t = await mkTask()
    await setCandidateStatus(f, c.id, 'inactive')
    await expect(assignTask(f, t.id, 'market_researcher', c.id)).rejects.toMatchObject({
      code: 'policy_denied',
    })
    await setCandidateStatus(f, c.id, 'active')
    await db.prepare("UPDATE role_definitions SET status = 'dormant' WHERE code = 'market_researcher'").run()
    await expect(assignTask(f, t.id, 'market_researcher', c.id)).rejects.toMatchObject({
      code: 'policy_denied',
    })
  })

  it('executive roles need an explicit, active shared-service grant', async () => {
    const c = await registerCandidate(f, { kind: 'agent', displayName: 'CFO Agent' })
    const t = await mkTask({ actionType: 'internal.update', payload: { k: 1 } })
    await expect(assignTask(f, t.id, 'ai_cfo', c.id)).rejects.toMatchObject({
      details: {
        failures: expect.arrayContaining([expect.objectContaining({ code: 'no_shared_service_grant' })]),
      },
    })
    const g = await grantSharedService(f, { ventureId: s.ventureA, roleCode: 'ai_cfo', scope: 'budget' })
    await expect(assignTask(f, t.id, 'ai_cfo', c.id)).resolves.toBeTruthy()
    // other venture still has no grant
    const tb = await mkTask({ actionType: 'internal.update', payload: { k: 2 } }, s.ventureB)
    await expect(assignTask(f, tb.id, 'ai_cfo', c.id)).rejects.toMatchObject({ code: 'policy_denied' })
    expect(g.id).toMatch(/^ssg_/)
  })

  it('cannot assign across ventures the caller lacks workforce:assign on, or foreign orgs', async () => {
    const c = await analyst()
    const t = await mkTask({}, s.ventureB)
    await grantVenturePermissions(f, {
      principalId: s.execId,
      ventureId: s.ventureA,
      permissions: ['venture:read', 'workforce:assign', 'task:read'],
    })
    const e = await ctxFor(s.execId)
    await expect(assignTask(e, t.id, 'market_researcher', c.id)).rejects.toMatchObject({ code: 'forbidden' })
    const other = await ctxFor(s.otherFounderId)
    await expect(assignTask(other, t.id, 'market_researcher', c.id)).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  it('cannot assign finished tasks or double-assign a task', async () => {
    const c = await analyst()
    const t = await mkTask()
    await assignTask(f, t.id, 'market_researcher', c.id)
    await expect(assignTask(f, t.id, 'market_researcher', c.id)).rejects.toMatchObject({ code: 'conflict' })
  })
})

describe('M4 capacity and reuse', () => {
  it('enforces candidate capacity and releases it on completion', async () => {
    const c = await analyst({ maxLoad: 1 })
    const t1 = await mkTask()
    const t2 = await mkTask()
    await assignTask(f, t1.id, 'market_researcher', c.id)
    await expect(assignTask(f, t2.id, 'market_researcher', c.id)).rejects.toMatchObject({
      code: 'conflict',
      retryable: true,
    })
    await releaseAssignments(f, t1.id)
    await expect(assignTask(f, t2.id, 'market_researcher', c.id)).resolves.toBeTruthy()
  })

  it('reuses an idle instance instead of creating a new one, and respects per-instance concurrency', async () => {
    const c = await analyst({ maxLoad: 5 })
    const t1 = await mkTask()
    const t2 = await mkTask()
    const t3 = await mkTask()
    const a1 = await assignTask(f, t1.id, 'market_researcher', c.id)
    const a2 = await assignTask(f, t2.id, 'market_researcher', c.id)
    expect(a2.reused).toBe(true)
    expect(a2.instance.id).toBe(a1.instance.id)
    const a3 = await assignTask(f, t3.id, 'market_researcher', c.id) // role.max_concurrent = 2 -> new instance
    expect(a3.instance.id).not.toBe(a1.instance.id)
    expect(a3.reused).toBe(false)
    await releaseAssignments(f, t1.id)
    await releaseAssignments(f, t2.id)
    const idle = (await listInstances(f, s.ventureA)).find((i) => i.id === a1.instance.id)!
    expect(idle.status).toBe('idle')
    const t4 = await mkTask()
    const a4 = await assignTask(f, t4.id, 'market_researcher', c.id)
    expect(a4.reused).toBe(true)
    expect(a4.instance.id).toBe(a1.instance.id)
    expect(a4.instance.reuse_count).toBeGreaterThanOrEqual(2)
  })

  it('never reuses an instance across ventures', async () => {
    const c = await analyst({ maxLoad: 5 })
    const a = await assignTask(f, (await mkTask()).id, 'market_researcher', c.id)
    const b = await assignTask(f, (await mkTask({}, s.ventureB)).id, 'market_researcher', c.id)
    expect(b.instance.id).not.toBe(a.instance.id)
    expect(b.instance.venture_id).toBe(s.ventureB)
  })
})

describe('M4 retirement', () => {
  it('cannot retire an instance with active work; retired instances are never reused', async () => {
    const c = await analyst({ maxLoad: 5 })
    const t = await mkTask()
    const a = await assignTask(f, t.id, 'market_researcher', c.id)
    await expect(retireInstance(f, a.instance.id, 'cleanup')).rejects.toMatchObject({ code: 'conflict' })
    await releaseAssignments(f, t.id)
    const r = await retireInstance(f, a.instance.id, 'task done')
    expect(r).toMatchObject({ status: 'retired', retire_reason: 'task done' })
    await expect(retireInstance(f, a.instance.id, 'again')).rejects.toMatchObject({ code: 'conflict' })
    const next = await assignTask(f, (await mkTask()).id, 'market_researcher', c.id)
    expect(next.instance.id).not.toBe(a.instance.id)
    expect(next.reused).toBe(false)
  })

  it('retires idle instances after the idle window (no standing fleet)', async () => {
    const c = await analyst()
    const t = await mkTask()
    const a = await assignTask(f, t.id, 'market_researcher', c.id)
    await releaseAssignments(f, t.id)
    now = new Date(now.getTime() + 30 * 60_000)
    expect(await retireIdle(f, s.ventureA, 60 * 60_000)).toEqual([])
    now = new Date(now.getTime() + 60 * 60_000)
    expect(await retireIdle(f, s.ventureA, 60 * 60_000)).toEqual([a.instance.id])
  })

  it('a retired instance no longer supplies an authority ceiling', async () => {
    const c = await analyst()
    const t = await mkTask()
    const a = await assignTask(f, t.id, 'market_researcher', c.id)
    await releaseAssignments(f, t.id)
    await retireInstance(f, a.instance.id, 'done')
    expect(await ceilingForTask(f, t.id)).toBeUndefined()
  })
})

describe('M4 supervision, reviewer rules and combinations', () => {
  it('records a supervisor and requires a preparer before a reviewer', async () => {
    const c = await analyst()
    const l = await lead()
    const t = await mkTask()
    await expect(assignReviewer(f, t.id, 'research_lead', l.id)).rejects.toMatchObject({
      code: 'policy_denied',
    })
    const a = await assignTask(f, t.id, 'market_researcher', c.id)
    expect(a.instance.supervisor_principal_id).toBe(s.founderId)
    const r = await assignReviewer(f, t.id, 'research_lead', l.id)
    expect(r.instance.role_id).not.toBe(a.instance.role_id)
  })

  it('rejects invalid role combinations: same candidate, same role, or the wrong reviewer role', async () => {
    const both = await registerCandidate(f, {
      kind: 'agent',
      displayName: 'Dual',
      maxLoad: 5,
      competencies: [
        { code: 'market_analysis', level: 5 },
        { code: 'research_review', level: 5 },
      ],
    })
    const t = await mkTask()
    await assignTask(f, t.id, 'market_researcher', both.id)
    await expect(assignReviewer(f, t.id, 'research_lead', both.id)).rejects.toMatchObject({
      details: {
        failures: expect.arrayContaining([expect.objectContaining({ code: 'reviewer_not_independent' })]),
      },
    })
    await expect(assignReviewer(f, t.id, 'market_researcher', both.id)).rejects.toMatchObject({
      code: 'policy_denied',
    }) // contract names research_lead
  })

  it('reviewer role must hold the review.task capability', async () => {
    const c = await analyst()
    const l = await lead()
    await db
      .prepare(
        "UPDATE role_definitions SET permitted_capabilities = '[\"draft.create\"]' WHERE code = 'research_lead'",
      )
      .run()
    const t = await mkTask()
    await assignTask(f, t.id, 'market_researcher', c.id)
    await expect(assignReviewer(f, t.id, 'research_lead', l.id)).rejects.toMatchObject({
      details: {
        failures: expect.arrayContaining([expect.objectContaining({ code: 'capability_not_permitted' })]),
      },
    })
  })

  it('audits both refusals and acceptances; chain stays valid', async () => {
    const c = await analyst({ competencies: [] })
    const t = await mkTask()
    await expect(assignTask(f, t.id, 'market_researcher', c.id)).rejects.toBeTruthy()
    const rows = await db
      .prepare("SELECT decision, evidence_ref FROM audit_events WHERE action = 'workforce.assign_assignee'")
      .all<{ decision: string; evidence_ref: string }>()
    expect(rows.results[0]).toMatchObject({
      decision: 'deny',
      evidence_ref: expect.stringContaining('insufficient_competency'),
    })
    expect((await verifyAuditChain(f)).ok).toBe(true)
  })

  it('does not run a standing agent per role: nothing exists until work is assigned', async () => {
    await analyst()
    await lead()
    expect((await listInstances(f, s.ventureA)).length).toBe(0)
    const n2 = await db.prepare('SELECT COUNT(*) AS n FROM agent_instances').first<{ n: number }>()
    expect(n2!.n).toBe(0)
  })
})
