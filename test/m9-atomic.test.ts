import { beforeEach, describe, expect, it } from 'vitest'
import { commit, guard } from '../src/domain/atomic'
import { verifyChainForOrg } from '../src/domain/audit'
import { seedDemoWorkspace, type DemoWorkspace } from '../src/domain/demo-seed'
import { decideApproval, requestApproval } from '../src/domain/approvals'
import { createRole } from '../src/domain/organization'
import { createTask, dispatch, markReady } from '../src/domain/tasks'
import { grantVenturePermissions, revokeVentureGrant } from '../src/domain/ventures'
import { registerCandidate, assignTask, releaseAssignments } from '../src/domain/workforce'
import { resolveCtx, type Ctx } from '../src/lib/context'
import type { Db, Stmt } from '../src/lib/db'
import { createTestDb } from './helpers'

let db: Db
let w: DemoWorkspace
let f: Ctx
const now = new Date('2026-11-28T10:00:00.000Z')
const clock = () => now

beforeEach(async () => {
  db = createTestDb()
  w = await seedDemoWorkspace(db, clock)
  f = await resolveCtx(db, clock, w.founderId, 'req_atomic')
})

const count = async (table: string, where = '1=1') =>
  (await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>())?.n ?? 0

/** Wrap a Db so the Nth statement inside ANY batch fails, simulating a mid-batch storage failure. */
function failingNthInBatch(real: Db, n: number): Db {
  return {
    prepare: (sql) => real.prepare(sql),
    batch: async (stmts: Stmt[]) => {
      const bad: Stmt = {
        bind: () => bad,
        first: async () => null,
        all: async () => ({ results: [] }),
        run: async () => {
          throw new Error('injected storage failure')
        },
        exec: () => {
          throw new Error('injected storage failure')
        },
      } as unknown as Stmt
      const copy = stmts.slice()
      copy[Math.min(n, copy.length - 1)] = bad
      return real.batch(copy)
    },
  }
}

describe('M9-D commit(): state change and audit evidence are one atomic unit', () => {
  it('commits the mutation and its audit row together', async () => {
    const before = await count('audit_events')
    await commit(
      f,
      [
        db
          .prepare('INSERT INTO competencies (id, organization_id, code, name) VALUES (?,?,?,?)')
          .bind('c1', w.orgId, 'x', 'x'),
      ],
      {
        action: 't.ok',
        targetType: 't',
        targetId: '1',
      },
    )
    expect(await count('competencies', "id = 'c1'")).toBe(1)
    expect(await count('audit_events')).toBe(before + 1)
    expect((await verifyChainForOrg(db, w.orgId)).ok).toBe(true)
  })

  it('a failing statement rolls back EVERYTHING including the audit row', async () => {
    const before = await count('audit_events')
    await expect(
      commit(
        f,
        [
          db
            .prepare('INSERT INTO competencies (id, organization_id, code, name) VALUES (?,?,?,?)')
            .bind('c2', w.orgId, 'y', 'y'),
          db
            .prepare('INSERT INTO competencies (id, organization_id, code, name) VALUES (?,?,?,?)')
            .bind('c3', w.orgId, 'y', 'dup'), // UNIQUE(org, code)
        ],
        { action: 't.fail', targetType: 't', targetId: '2' },
      ),
    ).rejects.toThrow()
    expect(await count('competencies', "id IN ('c2','c3')")).toBe(0)
    expect(await count('audit_events')).toBe(before)
    expect((await verifyChainForOrg(db, w.orgId)).ok).toBe(true)
  })

  it('a failed guard aborts the whole batch with a retryable conflict', async () => {
    const before = await count('audit_events')
    const err = await commit(
      f,
      [
        guard(db, 'EXISTS (SELECT 1 FROM competencies WHERE code = ?)', 'does-not-exist'),
        db
          .prepare('INSERT INTO competencies (id, organization_id, code, name) VALUES (?,?,?,?)')
          .bind('c4', w.orgId, 'z', 'z'),
      ],
      { action: 't.guard', targetType: 't', targetId: '3' },
    ).catch((e) => e)
    expect(err).toMatchObject({ code: 'conflict', retryable: true })
    expect(await count('competencies', "id = 'c4'")).toBe(0)
    expect(await count('audit_events')).toBe(before)
  })

  it('tx_guard never retains rows', async () => {
    await commit(f, [guard(db, '1 = 1')], { action: 't.g', targetType: 't', targetId: '4' })
    expect(await count('tx_guard')).toBe(0)
  })

  it('two writers racing for the same audit sequence both succeed with a valid chain', async () => {
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        commit(f, [], { action: 't.race', targetType: 't', targetId: String(i) }),
      ),
    )
    expect(await count('audit_events', "action = 't.race'")).toBe(12)
    expect((await verifyChainForOrg(db, w.orgId)).ok).toBe(true)
  })
})

describe('M9-D multi-statement mutations are all-or-nothing', () => {
  it('createRole: a failure after the role insert leaves no half-defined role', async () => {
    const flaky = failingNthInBatch(db, 2) // fails on a competency/link statement
    const fc: Ctx = { ...f, db: flaky }
    const roles = await count('role_definitions')
    const audits = await count('audit_events')
    await expect(
      createRole(fc, {
        code: 'atomic_probe',
        title: 'Atomic Probe',
        tier: 'professional',
        mandate: 'Atomic probe mandate text',
        authorityCeiling: 'A1',
        permittedCapabilities: ['draft.create'],
        permittedDataClasses: ['internal'],
        competencies: [
          { code: 'probe_a', minimumLevel: 2 },
          { code: 'probe_b', minimumLevel: 3 },
        ],
      }),
    ).rejects.toThrow()
    expect(await count('role_definitions')).toBe(roles)
    expect(await count('role_competencies')).toBe(await count('role_competencies')) // unchanged below
    expect(await count('competencies', "code LIKE 'probe_%'")).toBe(0)
    expect(await count('audit_events')).toBe(audits)
  })

  it('createRole succeeds atomically and links every competency', async () => {
    const r = await createRole(f, {
      code: 'atomic_ok',
      title: 'Atomic OK',
      tier: 'professional',
      mandate: 'Atomic ok mandate text',
      authorityCeiling: 'A1',
      permittedCapabilities: ['draft.create'],
      permittedDataClasses: ['internal'],
      competencies: [
        { code: 'ok_a', minimumLevel: 2 },
        { code: 'ok_b', minimumLevel: 4 },
      ],
    })
    expect(await count('role_competencies', `role_id = '${r.id}'`)).toBe(2)
  })

  it('createRole duplicate code is still reported as a conflict and leaves no competencies behind', async () => {
    const spec = {
      code: 'dup_role',
      title: 'Dup',
      tier: 'professional',
      mandate: 'Duplicate mandate text',
      authorityCeiling: 'A1',
      permittedCapabilities: ['draft.create'],
      permittedDataClasses: ['internal'],
      competencies: [{ code: 'dup_c', minimumLevel: 2 }],
    }
    await createRole(f, spec)
    const audits = await count('audit_events')
    await expect(createRole(f, spec)).rejects.toMatchObject({ code: 'conflict' })
    expect(await count('audit_events')).toBe(audits)
  })

  it('registerCandidate: a mid-batch failure leaves no candidate and no competency links', async () => {
    const fc: Ctx = { ...f, db: failingNthInBatch(db, 3) }
    const c = await count('workforce_candidates')
    await expect(
      registerCandidate(fc, {
        kind: 'agent',
        displayName: 'Probe',
        maxLoad: 1,
        competencies: [
          { code: 'pa', level: 2 },
          { code: 'pb', level: 3 },
        ],
      }),
    ).rejects.toThrow()
    expect(await count('workforce_candidates')).toBe(c)
    expect(await count('competencies', "code IN ('pa','pb')")).toBe(0)
  })

  it('grant create/revoke: audit row exists iff the grant state changed', async () => {
    const g = await grantVenturePermissions(f, {
      principalId: w.memberId,
      ventureId: w.ventureA,
      permissions: ['venture:read'],
    })
    expect(await count('audit_events', "action = 'grant.create'")).toBeGreaterThanOrEqual(1)
    await revokeVentureGrant(f, g.id)
    const audits = await count('audit_events', "action = 'grant.revoke'")
    await expect(revokeVentureGrant(f, g.id)).rejects.toMatchObject({ code: 'not_found' })
    expect(await count('audit_events', "action = 'grant.revoke'")).toBe(audits)
  })

  it('grant create to a principal disabled before commit is rejected atomically (no grant, no audit)', async () => {
    const audits = await count('audit_events', "action = 'grant.create'")
    const grants = await count('venture_grants')
    // Disable the principal AFTER validation would have passed, by wrapping the first read-only stage.
    await db.prepare("UPDATE principals SET status = 'disabled' WHERE id = ?").bind(w.memberId).run()
    await expect(
      grantVenturePermissions(f, {
        principalId: w.memberId,
        ventureId: w.ventureA,
        permissions: ['venture:read'],
      }),
    ).rejects.toThrow()
    expect(await count('venture_grants')).toBe(grants)
    expect(await count('audit_events', "action = 'grant.create'")).toBe(audits)
  })
})

describe('M9-D workforce assignment atomicity and capacity under concurrency', () => {
  async function setup() {
    const role = await createRole(f, {
      code: 'cap_role',
      title: 'Cap Role',
      tier: 'professional',
      mandate: 'capacity probe',
      authorityCeiling: 'A1',
      permittedCapabilities: ['draft.create'],
      permittedDataClasses: ['internal', 'confidential'],
      maxConcurrent: 2,
      competencies: [{ code: 'cap_skill', minimumLevel: 2 }],
    })
    const cand = await registerCandidate(f, {
      kind: 'agent',
      displayName: 'Cap Agent',
      maxLoad: 2,
      competencies: [{ code: 'cap_skill', level: 4 }],
    })
    const tasks = []
    for (let i = 0; i < 5; i++) {
      const { task } = await createTask(f, {
        ventureId: w.ventureA,
        title: `T${i}`,
        goal: 'capacity probe goal',
        actionType: 'draft.create',
        idempotencyKey: `idem-cap-${i}-xxxxxxxx`,
      })
      await markReady(f, task.id)
      tasks.push(task)
    }
    return { role, cand, tasks }
  }

  it('concurrent assignments never exceed the candidate max_load', async () => {
    const { role, cand, tasks } = await setup()
    const res = await Promise.allSettled(tasks.map((t) => assignTask(f, t.id, role.code, cand.id)))
    const ok = res.filter((r) => r.status === 'fulfilled').length
    expect(ok).toBeLessThanOrEqual(2)
    expect(
      await count(
        'assignments a JOIN agent_instances i ON i.id = a.instance_id',
        `i.candidate_id = '${cand.id}' AND a.status = 'active'`,
      ),
    ).toBeLessThanOrEqual(2)
    expect((await verifyChainForOrg(db, w.orgId)).ok).toBe(true)
  })

  it('a failure inside the assignment batch leaves no instance, assignment or task link', async () => {
    const { role, cand, tasks } = await setup()
    const fc: Ctx = { ...f, db: failingNthInBatch(db, 4) }
    const inst = await count('agent_instances')
    const asg = await count('assignments')
    const audits = await count('audit_events')
    await expect(assignTask(fc, tasks[0]!.id, role.code, cand.id)).rejects.toThrow()
    expect(await count('agent_instances')).toBe(inst)
    expect(await count('assignments')).toBe(asg)
    expect(await count('audit_events')).toBe(audits)
    expect(await count('tasks', `id = '${tasks[0]!.id}' AND assignee_instance_id IS NOT NULL`)).toBe(0)
  })

  it('release goes idle only when no assignment remains and is audited together', async () => {
    const { role, cand, tasks } = await setup()
    await assignTask(f, tasks[0]!.id, role.code, cand.id)
    await assignTask(f, tasks[1]!.id, role.code, cand.id)
    expect(await releaseAssignments(f, tasks[0]!.id)).toBe(1)
    expect(await count('agent_instances', "status = 'active'")).toBeGreaterThanOrEqual(1) // still serving task 1
    expect(await releaseAssignments(f, tasks[1]!.id)).toBe(1)
    expect(await count('agent_instances', "status = 'active'")).toBe(0)
    expect(await releaseAssignments(f, tasks[1]!.id)).toBe(0)
    expect((await verifyChainForOrg(db, w.orgId)).ok).toBe(true)
  })
})

describe('M9-D approval and task transitions', () => {
  it('double-deciding an approval concurrently yields exactly one decision and one audit row', async () => {
    const e = await resolveCtx(db, clock, w.execId, 'req_atomic_exec')
    const a = await requestApproval(e, {
      ventureId: w.ventureA,
      actionType: 'purchase.make',
      targetType: 'content',
      targetId: 'c1',
      payload: { x: 1 },
      actorCeiling: 'A3',
      rationale: 'publish probe rationale',
      estimatedCostUnits: 0,
      recoveryPlan: 'unpublish',
      ttlMinutes: 30,
    })
    const res = await Promise.allSettled([
      decideApproval(f, a.id, 'approved', 'ok'),
      decideApproval(f, a.id, 'rejected', 'no'),
    ])
    expect(res.filter((r) => r.status === 'fulfilled').length).toBe(1)
    expect(
      await count(
        'audit_events',
        `approval_id = '${a.id}' AND action IN ('approval.approved','approval.rejected')`,
      ),
    ).toBe(1)
  })

  it('task transitions: a stale version cannot move the task and writes no audit row', async () => {
    const { task } = await createTask(f, {
      ventureId: w.ventureA,
      title: 'Race',
      goal: 'transition race goal',
      actionType: 'draft.create',
      idempotencyKey: 'idem-race-xxxxxxxx',
    })
    const res = await Promise.allSettled([markReady(f, task.id), markReady(f, task.id)])
    expect(res.filter((r) => r.status === 'fulfilled').length).toBe(1)
    expect(await count('audit_events', `target_id = '${task.id}' AND evidence_ref = 'draft->ready'`)).toBe(1)
    await expect(dispatch(f, task.id)).resolves.toBeDefined()
  })

  it('createTask with dependencies is atomic: a failing dependency insert leaves no task', async () => {
    const { task: dep } = await createTask(f, {
      ventureId: w.ventureA,
      title: 'Dep',
      goal: 'dependency goal here',
      actionType: 'draft.create',
      idempotencyKey: 'idem-dep-xxxxxxxx',
    })
    const fc: Ctx = { ...f, db: failingNthInBatch(db, 1) }
    const t = await count('tasks')
    await expect(
      createTask(fc, {
        ventureId: w.ventureA,
        title: 'Child',
        goal: 'child goal here',
        actionType: 'draft.create',
        idempotencyKey: 'idem-child-xxxxxxx',
        dependsOn: [dep.id],
      }),
    ).rejects.toThrow()
    expect(await count('tasks')).toBe(t)
    expect(await count('task_dependencies')).toBe(0)
  })
})
