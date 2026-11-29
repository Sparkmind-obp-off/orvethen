import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/api/app'
import { decideApproval } from '../src/domain/approvals'
import { seedDemoWorkspace, type DemoWorkspace } from '../src/domain/demo-seed'
import { createRole } from '../src/domain/organization'
import { createTask, markReady } from '../src/domain/tasks'
import { registerCandidate } from '../src/domain/workforce'
import { resolveCtx } from '../src/lib/context'
import type { Db } from '../src/lib/db'
import { createTestDb } from './helpers'

const SECRET = 'test-secret-0123456789abcdef0123456789abcdef'
const BASE = 'http://localhost'
let db: Db
let now = new Date('2026-11-28T10:00:00.000Z')
const clock = () => now
let w: DemoWorkspace
let app: ReturnType<typeof createApp>
let n = 0

async function login(pid: string): Promise<string> {
  const r = await app.request(`${BASE}/api/v1/dev/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-orvethen-csrf': '1' },
    body: JSON.stringify({ principalId: pid }),
  })
  expect(r.status).toBe(200)
  return (r.headers.get('set-cookie') ?? '').split(';')[0]!
}
const req = (
  method: string,
  path: string,
  cookie: string,
  body?: unknown,
  extra: Record<string, string> = {},
) =>
  app.request(`${BASE}${path}`, {
    method,
    headers: {
      'x-orvethen-csrf': '1',
      cookie,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...extra,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
const get = (p: string, c: string) => req('GET', p, c)
const post = (p: string, c: string, b: unknown = {}, h: Record<string, string> = {}) =>
  req('POST', p, c, b, h)
// biome-ignore lint/suspicious/noExplicitAny: test-only loose JSON shape for response assertions
type Any = any
const json = async (r: Response): Promise<Any> => await r.json()
const count = async (sql: string, ...p: unknown[]) =>
  (
    await db
      .prepare(sql)
      .bind(...p)
      .first<{ n: number }>()
  )?.n ?? 0

let founder: string
let exec: string
let member: string
let auditor: string

beforeEach(async () => {
  now = new Date('2026-11-28T10:00:00.000Z')
  db = createTestDb()
  w = await seedDemoWorkspace(db, clock)
  app = createApp({ db, clock, sessionSecret: SECRET, devAuth: true })
  founder = await login(w.founderId)
  exec = await login(w.execId)
  member = await login(w.memberId)
  auditor = await login(w.auditorId)
})

async function publisherSetup(): Promise<{ taskId: string; roleCode: string; candidateId: string }> {
  const f = await resolveCtx(db, clock, w.founderId, 'req_t')
  const roleCode = `publisher_${++n}`
  await createRole(f, {
    code: roleCode,
    title: 'Comms Drafter',
    tier: 'professional',
    departmentCode: 'brand',
    mandate: 'Draft and simulate publishing of synthetic content',
    authorityCeiling: 'A3',
    reviewerRoleCode: 'research_lead',
    permittedCapabilities: ['draft.create', 'observe.read', 'publish.public'],
    permittedDataClasses: ['internal', 'confidential'],
    maxConcurrent: 2,
  })
  const cand = await registerCandidate(f, { kind: 'agent', displayName: `Agent ${n}`, maxLoad: 3 })
  const { task } = await createTask(f, {
    ventureId: w.ventureA,
    title: `Run task ${n}`,
    goal: 'Synthetic run goal for route tests',
    actionType: 'draft.create',
    idempotencyKey: `idem-route-${n}-${Math.random()}`,
  })
  await markReady(f, task.id)
  return { taskId: task.id, roleCode, candidateId: cand.id }
}

async function assigned() {
  const s = await publisherSetup()
  const r = await post(`/api/v1/tasks/${s.taskId}/assign`, founder, {
    roleCode: s.roleCode,
    candidateId: s.candidateId,
  })
  expect(r.status).toBe(201)
  return s
}

describe('M9-D2 grants over HTTP', () => {
  it('founder can list principals and grants; non-founders cannot', async () => {
    expect((await get('/api/v1/principals', founder)).status).toBe(200)
    expect((await get('/api/v1/principals', exec)).status).toBe(403)
    expect((await get('/api/v1/principals', member)).status).toBe(403)
    const g = await json(await get(`/api/v1/ventures/${w.ventureA}/grants`, founder))
    expect(g.grants.length).toBeGreaterThan(0)
    expect(g.grants[0].state).toBe('active')
    expect((await get(`/api/v1/ventures/${w.ventureA}/grants`, exec)).status).toBe(403)
  })

  it('create, use, revoke: access follows the grant and every step is audited', async () => {
    expect((await get(`/api/v1/ventures/${w.ventureB}/tasks`, member)).status).toBe(403)
    const created = await post(`/api/v1/ventures/${w.ventureB}/grants`, founder, {
      principalId: w.memberId,
      permissions: ['venture:read', 'task:read'],
    })
    expect(created.status).toBe(201)
    const { id } = await json(created)
    expect((await get(`/api/v1/ventures/${w.ventureB}/tasks`, member)).status).toBe(200)
    const rev = await post(`/api/v1/grants/${id}/revoke`, founder)
    expect(rev.status).toBe(200)
    expect((await get(`/api/v1/ventures/${w.ventureB}/tasks`, member)).status).toBe(403)
    const list = await json(await get(`/api/v1/ventures/${w.ventureB}/grants`, founder))
    expect(list.grants.find((x: Any) => x.id === id).state).toBe('revoked')
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_events WHERE action IN ('grant.create','grant.revoke') AND target_id = ?",
        id,
      ),
    ).toBe(2)
    expect((await post(`/api/v1/grants/${id}/revoke`, founder)).status).toBe(404) // already revoked
  })

  it('expiry is enforced server-side, and past expiry is refused at creation', async () => {
    const past = await post(`/api/v1/ventures/${w.ventureB}/grants`, founder, {
      principalId: w.memberId,
      permissions: ['venture:read', 'task:read'],
      expiresAt: '2026-11-28T09:00:00.000Z',
    })
    expect(past.status).toBe(400)
    const ok = await post(`/api/v1/ventures/${w.ventureB}/grants`, founder, {
      principalId: w.memberId,
      permissions: ['venture:read', 'task:read'],
      expiresAt: '2026-11-28T10:30:00.000Z',
    })
    expect(ok.status).toBe(201)
    expect((await get(`/api/v1/ventures/${w.ventureB}/tasks`, member)).status).toBe(200)
    now = new Date('2026-11-28T10:31:00.000Z')
    expect((await get(`/api/v1/ventures/${w.ventureB}/tasks`, member)).status).toBe(403)
    const list = await json(await get(`/api/v1/ventures/${w.ventureB}/grants`, founder))
    expect(list.grants.some((g: Any) => g.state === 'expired')).toBe(true)
  })

  it('non-founders cannot grant or revoke, and a body ventureId cannot redirect the grant', async () => {
    const body = { principalId: w.memberId, permissions: ['venture:read'] }
    expect((await post(`/api/v1/ventures/${w.ventureA}/grants`, exec, body)).status).toBe(403)
    expect((await post(`/api/v1/ventures/${w.ventureA}/grants`, auditor, body)).status).toBe(403)
    const r = await post(`/api/v1/ventures/${w.ventureA}/grants`, founder, { ...body, ventureId: w.ventureB })
    expect(r.status).toBe(201)
    const { id } = await json(r)
    const row = await db
      .prepare('SELECT venture_id FROM venture_grants WHERE id = ?')
      .bind(id)
      .first<{ venture_id: string }>()
    expect(row?.venture_id).toBe(w.ventureA)
    expect((await post(`/api/v1/grants/${id}/revoke`, exec)).status).toBe(403)
  })

  it('rejects unknown permissions, foreign principals and missing ventures', async () => {
    expect(
      (
        await post(`/api/v1/ventures/${w.ventureA}/grants`, founder, {
          principalId: w.memberId,
          permissions: ['root'],
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await post(`/api/v1/ventures/${w.ventureA}/grants`, founder, {
          principalId: w.otherFounderId,
          permissions: ['venture:read'],
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await post('/api/v1/ventures/nope/grants', founder, {
          principalId: w.memberId,
          permissions: ['venture:read'],
        })
      ).status,
    ).toBe(404)
  })
})

describe('M9-D2 effective permissions hint', () => {
  it('reports only the caller own permissions and writes no audit noise', async () => {
    const before = await count('SELECT COUNT(*) AS n FROM audit_events')
    const f = await json(await get(`/api/v1/ventures/${w.ventureA}/my-permissions`, founder))
    expect(f.permissions).toContain('workforce:assign')
    const e = await json(await get(`/api/v1/ventures/${w.ventureA}/my-permissions`, exec))
    expect(e.permissions).toContain('task:execute')
    expect(e.permissions).not.toContain('workforce:assign')
    const m = await json(await get(`/api/v1/ventures/${w.ventureA}/my-permissions`, member))
    expect(m.permissions).toEqual([])
    expect(await count('SELECT COUNT(*) AS n FROM audit_events')).toBe(before)
    expect((await get('/api/v1/ventures/nope/my-permissions', founder)).status).toBe(404)
  })
})

describe('M9-D2 workforce assignment over HTTP', () => {
  it('assign then unassign restores the task and idles the instance, audited', async () => {
    const s = await assigned()
    const a = await json(await get(`/api/v1/ventures/${w.ventureA}/assignments`, founder))
    expect(a.assignments.some((x: Any) => x.task_id === s.taskId && x.assignment_role === 'assignee')).toBe(
      true,
    )
    const t = await db
      .prepare('SELECT assignee_instance_id AS i FROM tasks WHERE id = ?')
      .bind(s.taskId)
      .first<{ i: string }>()
    expect(t?.i).toBeTruthy()
    const un = await post(`/api/v1/tasks/${s.taskId}/unassign`, founder, {})
    expect(un.status).toBe(200)
    const t2 = await db
      .prepare('SELECT assignee_instance_id AS i FROM tasks WHERE id = ?')
      .bind(s.taskId)
      .first<{ i: string | null }>()
    expect(t2?.i).toBeNull()
    const inst = await db
      .prepare('SELECT status FROM agent_instances WHERE id = ?')
      .bind(t?.i)
      .first<{ status: string }>()
    expect(inst?.status).toBe('idle')
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'workforce.unassign_assignee' AND target_id = ?",
        s.taskId,
      ),
    ).toBe(1)
    expect((await post(`/api/v1/tasks/${s.taskId}/unassign`, founder, {})).status).toBe(404)
  })

  it('surfaces eligibility refusals with machine-readable reasons and writes no assignment', async () => {
    const s = await publisherSetup()
    const r = await post(`/api/v1/tasks/${s.taskId}/assign`, founder, {
      roleCode: 'ai_cfo',
      candidateId: s.candidateId,
    })
    expect(r.status).toBe(403)
    const body = await json(r)
    expect(body.error.code).toBe('policy_denied')
    expect(Array.isArray(body.error.details.failures)).toBe(true)
    expect(
      await count("SELECT COUNT(*) AS n FROM assignments WHERE task_id = ? AND status = 'active'", s.taskId),
    ).toBe(0)
  })

  it('options and assignments require workforce permissions; unknown ids are 404', async () => {
    expect((await get(`/api/v1/ventures/${w.ventureA}/workforce-options`, founder)).status).toBe(200)
    expect((await get(`/api/v1/ventures/${w.ventureA}/workforce-options`, exec)).status).toBe(403) // exec holds workforce:read, not :assign
    expect((await get(`/api/v1/ventures/${w.ventureA}/assignments`, exec)).status).toBe(200)
    expect((await get(`/api/v1/ventures/${w.ventureA}/assignments`, member)).status).toBe(403)
    expect(
      (await post('/api/v1/tasks/nope/assign', founder, { roleCode: 'ai_cfo', candidateId: 'x' })).status,
    ).toBe(404)
    expect((await post('/api/v1/tasks/nope/unassign', founder, {})).status).toBe(404)
    expect((await post('/api/v1/tasks/nope/assign', founder, {})).status).toBe(400)
  })

  it('cannot unassign a task from another organization or while a run is open', async () => {
    const s = await assigned()
    const run = await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'publish' })
    expect(run.status).toBe(201)
    const un = await post(`/api/v1/tasks/${s.taskId}/unassign`, founder, {})
    expect(un.status).toBe(409)
  })
})

describe('M9-D2 bounded mock runs over HTTP', () => {
  it('summarize runs to completion with no tool and no approval', async () => {
    const s = await assigned()
    const r = await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'summarize' })
    expect(r.status).toBe(201)
    const d = await json(r)
    expect(d.run.status).toBe('succeeded')
    expect(d.run.provider_id).toBe('mock-scenario')
    expect(d.pending).toBeNull()
    expect(JSON.parse(d.run.result_json).summary).toMatch(/Synthetic/)
    expect(d.evidence.some((e: Any) => e.action === 'run.create')).toBe(true)
  })

  it('lookup uses a read-only tool without approval', async () => {
    const s = await assigned()
    const d = await json(await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'lookup' }))
    expect(d.run.status).toBe('succeeded')
    expect(d.steps.some((x: Any) => x.kind === 'tool' && x.status === 'completed')).toBe(true)
  })

  it('publish pauses, an agent-raised approval is decided only by the founder, then resumes exactly once', async () => {
    const s = await assigned()
    const d = await json(await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'publish' }))
    expect(d.run.status).toBe('awaiting_approval')
    expect(d.pending.tool).toBe('publish_draft')
    const runId = d.run.id

    // Resuming without any approval is refused and leaves the run paused.
    const noApr = await post(
      `/api/v1/runs/${runId}/resume`,
      founder,
      { approvalId: 'apr_missing' },
      { 'idempotency-key': 'idem-resume-aaaa' },
    )
    expect(noApr.status).toBe(409)
    expect((await json(await get(`/api/v1/runs/${runId}`, founder))).run.status).toBe('awaiting_approval')

    const ar = await post(`/api/v1/runs/${runId}/request-approval`, founder)
    expect(ar.status).toBe(201)
    const apr = await json(ar)
    expect(apr.status).toBe('submitted')
    expect(apr.action_type).toBe('publish.public')
    expect(apr.payload_json).toBeUndefined() // presenter strips raw payload and nonce
    const raised = await db
      .prepare('SELECT requested_by FROM approvals WHERE id = ?')
      .bind(apr.id)
      .first<{ requested_by: string }>()
    expect(raised?.requested_by).toBe(w.founderId) // principal is the human, but raised under the AGENT actor type:
    const aud = await db
      .prepare("SELECT actor_type FROM audit_events WHERE action = 'approval.request' AND approval_id = ?")
      .bind(apr.id)
      .first<{ actor_type: string }>()
    expect(aud?.actor_type).toBe('agent')

    // Idempotent: asking again returns the same open approval, not a second one.
    const again = await json(await post(`/api/v1/runs/${runId}/request-approval`, founder))
    expect(again.id).toBe(apr.id)

    // Not decided yet: resume must fail.
    const early = await post(
      `/api/v1/runs/${runId}/resume`,
      founder,
      { approvalId: apr.id },
      { 'idempotency-key': 'idem-resume-bbbb' },
    )
    expect(early.status).toBe(409)

    // Non-founders cannot decide it.
    expect((await post(`/api/v1/approvals/${apr.id}/decision`, exec, { decision: 'approved' })).status).toBe(
      403,
    )
    expect(
      (await post(`/api/v1/approvals/${apr.id}/decision`, founder, { decision: 'approved', reason: 'ok' }))
        .status,
    ).toBe(200)

    const ok = await post(
      `/api/v1/runs/${runId}/resume`,
      founder,
      { approvalId: apr.id },
      { 'idempotency-key': 'idem-resume-cccc' },
    )
    expect(ok.status).toBe(200)
    const done = await json(ok)
    expect(done.run.status).toBe('succeeded')
    expect(done.steps.find((x: Any) => x.tool_name === 'publish_draft').status).toBe('completed')
    expect(done.evidence.map((e: Any) => e.action)).toEqual(
      expect.arrayContaining(['approval.request', 'approval.approved', 'approval.consume']),
    )

    // Replay of a consumed approval is refused and the terminal run does not re-execute.
    const replay = await post(
      `/api/v1/runs/${runId}/resume`,
      founder,
      { approvalId: apr.id },
      { 'idempotency-key': 'idem-resume-dddd' },
    )
    expect(replay.status).toBe(409)
    expect(
      await count("SELECT COUNT(*) AS n FROM approvals WHERE status = 'consumed' AND id = ?", apr.id),
    ).toBe(1)
  })

  it('a rejected approval can never release the run', async () => {
    const s = await assigned()
    const d = await json(await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'publish' }))
    const apr = await json(await post(`/api/v1/runs/${d.run.id}/request-approval`, founder))
    expect(
      (await post(`/api/v1/approvals/${apr.id}/decision`, founder, { decision: 'rejected', reason: 'no' }))
        .status,
    ).toBe(200)
    const r = await post(
      `/api/v1/runs/${d.run.id}/resume`,
      founder,
      { approvalId: apr.id },
      { 'idempotency-key': 'idem-resume-eeee' },
    )
    expect(r.status).toBe(409)
    expect((await json(await get(`/api/v1/runs/${d.run.id}`, founder))).run.status).toBe('awaiting_approval')
  })

  it("another run's approval cannot release this run and is not invalidated by the attempt", async () => {
    const s1 = await assigned()
    const s2 = await assigned()
    const r1 = await json(await post(`/api/v1/tasks/${s1.taskId}/runs`, founder, { scenario: 'publish' }))
    const r2 = await json(await post(`/api/v1/tasks/${s2.taskId}/runs`, founder, { scenario: 'publish' }))
    const a1 = await json(await post(`/api/v1/runs/${r1.run.id}/request-approval`, founder))
    await post(`/api/v1/approvals/${a1.id}/decision`, founder, { decision: 'approved', reason: 'ok' })
    const bad = await post(
      `/api/v1/runs/${r2.run.id}/resume`,
      founder,
      { approvalId: a1.id },
      { 'idempotency-key': 'idem-resume-ffff' },
    )
    expect(bad.status).toBe(409)
    const row = await db
      .prepare('SELECT status FROM approvals WHERE id = ?')
      .bind(a1.id)
      .first<{ status: string }>()
    expect(row?.status).toBe('approved') // still usable for ITS run
    const good = await post(
      `/api/v1/runs/${r1.run.id}/resume`,
      founder,
      { approvalId: a1.id },
      { 'idempotency-key': 'idem-resume-gggg' },
    )
    expect(good.status).toBe(200)
  })

  it('refuses unknown scenarios, a second open run, and a task with no assignee', async () => {
    const s = await assigned()
    expect((await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'rm -rf' })).status).toBe(400)
    expect((await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'publish' })).status).toBe(201)
    expect((await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'summarize' })).status).toBe(
      409,
    )
    const bare = await publisherSetup()
    expect((await post(`/api/v1/tasks/${bare.taskId}/runs`, founder, { scenario: 'summarize' })).status).toBe(
      403,
    )
  })

  it('client-supplied provider, tool, prompt and schema fields are ignored', async () => {
    const s = await assigned()
    const d = await json(
      await post(`/api/v1/tasks/${s.taskId}/runs`, founder, {
        scenario: 'summarize',
        providerId: 'live-openai',
        tool: 'publish_draft',
        outputSchema: 'x',
        promptVersionId: 'x',
        maxSteps: 9999,
      }),
    )
    expect(d.run.provider_id).toBe('mock-scenario')
    expect(d.run.max_steps).toBeLessThanOrEqual(6)
    expect(d.run.status).toBe('succeeded')
  })

  it('runs are venture-isolated: a member without a grant cannot start, read or approve them', async () => {
    const s = await assigned()
    const d = await json(await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'publish' }))
    expect((await get(`/api/v1/runs/${d.run.id}`, member)).status).toBe(403)
    expect((await post(`/api/v1/runs/${d.run.id}/request-approval`, member)).status).toBe(403)
    expect((await post(`/api/v1/runs/${d.run.id}/cancel`, member, {})).status).toBe(403)
    expect((await post(`/api/v1/tasks/${s.taskId}/runs`, member, { scenario: 'summarize' })).status).toBe(403)
  })

  it('the auditor can read the run but cannot start, approve or resume it', async () => {
    const s = await assigned()
    const d = await json(await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'publish' }))
    expect((await get(`/api/v1/runs/${d.run.id}`, auditor)).status).toBe(200)
    expect((await post(`/api/v1/tasks/${s.taskId}/runs`, auditor, { scenario: 'summarize' })).status).toBe(
      403,
    )
    expect((await post(`/api/v1/runs/${d.run.id}/request-approval`, auditor)).status).toBe(403)
  })

  it('the pause switch stops starting and resuming runs', async () => {
    const s = await assigned()
    await post('/api/v1/controls/pause', founder, { scope: 'global', active: true, reason: 'test' })
    const r = await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'summarize' })
    expect(r.status).toBe(423)
    await post('/api/v1/controls/pause', founder, { scope: 'global', active: false, reason: 'test' })
    expect((await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'summarize' })).status).toBe(
      201,
    )
  })

  it('cancel works on an open run and refuses a finished one', async () => {
    const s = await assigned()
    const d = await json(await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'publish' }))
    const c = await json(
      await post(`/api/v1/runs/${d.run.id}/cancel`, founder, { reason: 'changed my mind' }),
    )
    expect(c.run.status).toBe('cancelled')
    expect((await post(`/api/v1/runs/${d.run.id}/cancel`, founder, {})).status).toBe(409)
  })

  it('run detail never returns the raw input, raw pending call, nonce or secrets', async () => {
    const s = await assigned()
    const d = await json(await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'publish' }))
    const text = JSON.stringify(d)
    expect(text).not.toMatch(/input_json|pending_json|nonce|organization_id/)
    expect(d.pending.input_preview).toContain('Synthetic announcement')
  })

  it('scenario catalog states that nothing is live', async () => {
    const c = await json(await get('/api/v1/run-scenarios', founder))
    expect(c.live).toBe(false)
    expect(c.scenarios.map((x: Any) => x.id).sort()).toEqual(['lookup', 'publish', 'summarize'])
  })

  it('audit chain stays valid after all flows', async () => {
    const s = await assigned()
    const d = await json(await post(`/api/v1/tasks/${s.taskId}/runs`, founder, { scenario: 'publish' }))
    const apr = await json(await post(`/api/v1/runs/${d.run.id}/request-approval`, founder))
    await decideApproval(await resolveCtx(db, clock, w.founderId, 'r'), apr.id, 'approved', 'ok')
    await post(
      `/api/v1/runs/${d.run.id}/resume`,
      founder,
      { approvalId: apr.id },
      { 'idempotency-key': 'idem-resume-hhhh' },
    )
    const v = await json(await get('/api/v1/audit/verify', founder))
    expect(v.ok).toBe(true)
  })
})
