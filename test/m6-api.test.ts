import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/api/app'
import { signSession } from '../src/api/session'
import { seedDemoWorkspace, type DemoWorkspace } from '../src/domain/demo-seed'
import type { Db } from '../src/lib/db'
import { createTestDb } from './helpers'

const SECRET = 'test-secret-0123456789abcdef0123456789abcdef'
let db: Db
let now = new Date('2026-11-28T10:00:00.000Z')
const clock = () => now
let w: DemoWorkspace
let app: ReturnType<typeof createApp>
const BASE = 'http://localhost'

const mkApp = (over: Partial<Parameters<typeof createApp>[0]> = {}) =>
  createApp({ db, clock, sessionSecret: SECRET, devAuth: true, ...over })

async function login(pid: string, base = BASE): Promise<string> {
  const r = await app.request(`${base}/api/v1/dev/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-orvethen-csrf': '1' },
    body: JSON.stringify({ principalId: pid }),
  })
  expect(r.status).toBe(200)
  return (r.headers.get('set-cookie') ?? '').split(';')[0]!
}
const get = (path: string, cookie?: string, base = BASE) =>
  app.request(`${base}${path}`, { headers: cookie ? { cookie } : {} })
const post = (path: string, body: unknown, cookie?: string, extra: Record<string, string> = {}) =>
  app.request(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-orvethen-csrf': '1',
      ...(cookie ? { cookie } : {}),
      ...extra,
    },
    body: JSON.stringify(body),
  })

beforeEach(async () => {
  now = new Date('2026-11-28T10:00:00.000Z')
  db = createTestDb()
  w = await seedDemoWorkspace(db, clock)
  app = mkApp()
})

describe('M6 authentication and session', () => {
  it('rejects unauthenticated, tampered, expired and malformed sessions', async () => {
    expect((await get('/api/v1/cockpit')).status).toBe(401)
    expect((await get('/api/v1/cockpit', 'orv_session=garbage')).status).toBe(401)
    const good = await signSession(SECRET, w.founderId, now)
    expect((await get('/api/v1/cockpit', `orv_session=${good}x`)).status).toBe(401)
    const forged = await signSession('another-secret-0123456789abcdef012345', w.founderId, now)
    expect((await get('/api/v1/cockpit', `orv_session=${forged}`)).status).toBe(401)
    const expired = await signSession(SECRET, w.founderId, new Date('2026-11-27T00:00:00.000Z'))
    expect((await get('/api/v1/cockpit', `orv_session=${expired}`)).status).toBe(401)
    expect(
      (await get('/api/v1/cockpit', `orv_session=${await signSession(SECRET, 'prn_ghost', now)}`)).status,
    ).toBe(401)
  })
  it('refuses to sign with a missing or weak secret and ignores sessions when no secret is configured', async () => {
    await expect(signSession('short', w.founderId, now)).rejects.toThrow()
    const good = await signSession(SECRET, w.founderId, now)
    const noSecret = mkApp({ sessionSecret: undefined })
    expect(
      (await noSecret.request(`${BASE}/api/v1/cockpit`, { headers: { cookie: `orv_session=${good}` } }))
        .status,
    ).toBe(401)
  })
  it('dev login is disabled unless devAuth is on AND the host is loopback', async () => {
    app = mkApp({ devAuth: false })
    expect((await get('/api/v1/dev/personas')).status).toBe(404)
    app = mkApp({ devAuth: true })
    expect((await get('/api/v1/dev/personas', undefined, 'https://orvethen.example.com')).status).toBe(404)
    const r = await app.request('https://orvethen.example.com/api/v1/dev/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-orvethen-csrf': '1' },
      body: JSON.stringify({ principalId: w.founderId }),
    })
    expect(r.status).toBe(404)
    expect((await get('/api/v1/dev/personas')).status).toBe(200)
  })
  it('session cookie is HttpOnly + SameSite=Strict and carries only a principal id', async () => {
    const r = await app.request(`${BASE}/api/v1/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-orvethen-csrf': '1' },
      body: JSON.stringify({ principalId: w.founderId }),
    })
    const c = r.headers.get('set-cookie') ?? ''
    expect(c).toMatch(/HttpOnly/i)
    expect(c).toMatch(/SameSite=Strict/i)
    const payload = JSON.parse(atob(c.split('=')[1]!.split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/')))
    expect(Object.keys(payload).sort()).toEqual(['exp', 'pid'])
  })
  it('role changes take effect immediately because the DB, not the token, is authoritative', async () => {
    const cookie = await login(w.founderId)
    expect((await get('/api/v1/controls', cookie)).status).toBe(200)
    await db.prepare("UPDATE memberships SET role = 'member' WHERE principal_id = ?").bind(w.founderId).run()
    expect((await get('/api/v1/controls', cookie)).status).toBe(403)
    await db.prepare("UPDATE principals SET status = 'disabled' WHERE id = ?").bind(w.founderId).run()
    expect((await get('/api/v1/me', cookie)).status).toBe(401)
  })
  it('a suspended organization locks everyone out', async () => {
    const cookie = await login(w.founderId)
    await db.prepare("UPDATE organizations SET status = 'suspended' WHERE id = ?").bind(w.orgId).run()
    expect((await get('/api/v1/me', cookie)).status).toBe(401)
  })
})

describe('M6 request hardening', () => {
  it('requires the CSRF header and same-origin for writes', async () => {
    const cookie = await login(w.founderId)
    const noHeader = await app.request(`${BASE}/api/v1/controls/pause`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: '{}',
    })
    expect(noHeader.status).toBe(403)
    expect(
      (
        await post('/api/v1/controls/pause', { scope: 'global', active: false }, cookie, {
          origin: 'https://evil.example',
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await post('/api/v1/controls/pause', { scope: 'global', active: false }, cookie, {
          'sec-fetch-site': 'cross-site',
        })
      ).status,
    ).toBe(403)
    expect(
      (await post('/api/v1/controls/pause', { scope: 'global', active: false }, cookie, { origin: BASE }))
        .status,
    ).toBe(200)
  })
  it('sends security headers and never caches API responses', async () => {
    const r = await get('/health')
    expect(r.headers.get('content-security-policy')).toContain("default-src 'self'")
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(r.headers.get('x-frame-options')).toBe('DENY')
    expect(r.headers.get('referrer-policy')).toBe('no-referrer')
    const cookie = await login(w.founderId)
    expect((await get('/api/v1/cockpit', cookie)).headers.get('cache-control')).toBe('no-store')
    expect(
      (await get('/health', undefined, 'https://x.example')).headers.get('strict-transport-security'),
    ).toContain('max-age')
  })
  it('rejects oversized bodies, wrong content type and malformed JSON with safe errors', async () => {
    const cookie = await login(w.founderId)
    const big = await app.request(`${BASE}/api/v1/ventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-orvethen-csrf': '1', cookie },
      body: JSON.stringify({ slug: 'x', name: 'y'.repeat(70_000) }),
    })
    expect(big.status).toBe(400)
    const wrongCt = await app.request(`${BASE}/api/v1/ventures`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', 'x-orvethen-csrf': '1', cookie },
      body: '{}',
    })
    expect(wrongCt.status).toBe(400)
    const bad = await app.request(`${BASE}/api/v1/ventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-orvethen-csrf': '1', cookie },
      body: '{nope',
    })
    expect(bad.status).toBe(400)
    const j = (await bad.json()) as { error: { code: string; request_id: string } }
    expect(j.error.code).toBe('validation_failed')
    expect(j.error.request_id).toMatch(/^req_/)
  })
  it('unhandled errors never leak internals', async () => {
    const cookie = await login(w.founderId)
    const broken = createApp({
      db: {
        ...db,
        prepare: () => {
          throw new Error('SECRET-SQL-INTERNALS')
        },
      } as unknown as Db,
      clock,
      sessionSecret: SECRET,
      devAuth: true,
    })
    const r = await broken.request(`${BASE}/api/v1/me`, { headers: { cookie } })
    const text = await r.text()
    expect(r.status).toBe(500)
    expect(text).not.toContain('SECRET-SQL-INTERNALS')
    expect(JSON.parse(text).error).toMatchObject({ code: 'internal', message: 'Internal error' })
  })
  it('rate limits writes per principal', async () => {
    const cookie = await login(w.founderId)
    let limited = false
    for (let i = 0; i < 130; i++) {
      const r = await post('/api/v1/controls/pause', { scope: 'global', active: false }, cookie)
      if (r.status === 429) {
        limited = true
        break
      }
    }
    expect(limited).toBe(true)
  })
  it('unknown API routes return a JSON 404, never HTML', async () => {
    const r = await get('/api/v1/nope', await login(w.founderId))
    expect(r.status).toBe(404)
    expect(r.headers.get('content-type')).toContain('application/json')
  })
})

describe('M6 tenant isolation over HTTP', () => {
  it('founder sees both ventures with real persisted state; demo is labelled', async () => {
    const cookie = await login(w.founderId)
    const j = (await (await get('/api/v1/cockpit', cookie)).json()) as {
      ventures: Array<{
        venture: { id: string; is_demo: number }
        tasks: Record<string, number>
        attention: number
      }>
      pendingApprovals: number
      demo: boolean
    }
    expect(j.demo).toBe(true)
    expect(j.ventures.length).toBe(2)
    const a = j.ventures.find((v) => v.venture.id === w.ventureA)!
    expect(a.tasks.awaiting_approval).toBe(1)
    expect(a.tasks.queued).toBe(1)
    expect(a.tasks.draft).toBe(1)
    expect(a.attention).toBeGreaterThanOrEqual(1)
    expect(j.pendingApprovals).toBe(1)
  })
  it('executive only sees granted ventures; member sees none; no data leaks across ventures', async () => {
    const e = await login(w.execId)
    const ej = (await (await get('/api/v1/cockpit', e)).json()) as {
      ventures: Array<{ venture: { id: string } }>
    }
    expect(ej.ventures.map((v) => v.venture.id)).toEqual([w.ventureA])
    expect((await get(`/api/v1/ventures/${w.ventureB}`, e)).status).toBe(403)
    expect((await get(`/api/v1/ventures/${w.ventureB}/tasks`, e)).status).toBe(403)
    expect((await get(`/api/v1/ventures/${w.ventureB}/runs`, e)).status).toBe(403)
    const m = await login(w.memberId)
    expect(((await (await get('/api/v1/cockpit', m)).json()) as { ventures: unknown[] }).ventures).toEqual([])
    expect((await get(`/api/v1/ventures/${w.ventureA}`, m)).status).toBe(403)
  })
  it('a task id from another venture is denied (IDOR) and a client-supplied venture id in the body is ignored', async () => {
    const f = await login(w.founderId)
    const bTasks = (
      (await (await get(`/api/v1/ventures/${w.ventureB}/tasks`, f)).json()) as {
        tasks: Array<{ id: string }>
      }
    ).tasks
    const e = await login(w.execId)
    expect((await get(`/api/v1/tasks/${bTasks[0]!.id}`, e)).status).toBe(403)
    expect((await post(`/api/v1/tasks/${bTasks[0]!.id}/cancel`, { reason: 'idor' }, e)).status).toBe(403)
    const created = await post(
      `/api/v1/ventures/${w.ventureA}/tasks`,
      {
        ventureId: w.ventureB,
        title: 'Smuggle',
        goal: 'Try to write into venture B',
        actionType: 'draft.create',
        payload: null,
      },
      e,
      { 'idempotency-key': 'api-idem-key-0001' },
    )
    expect(created.status).toBe(201)
    expect(((await created.json()) as { task: { venture_id: string } }).task.venture_id).toBe(w.ventureA)
    expect(
      (
        await post(
          `/api/v1/ventures/${w.ventureB}/tasks`,
          { title: 'Nope', goal: 'No grant on venture B' },
          e,
          { 'idempotency-key': 'api-idem-key-0002' },
        )
      ).status,
    ).toBe(403)
  })
  it('requires an Idempotency-Key for task creation and replays duplicates', async () => {
    const e = await login(w.execId)
    const body = {
      title: 'Idem',
      goal: 'Idempotent creation check',
      actionType: 'draft.create',
      payload: null,
    }
    expect((await post(`/api/v1/ventures/${w.ventureA}/tasks`, body, e)).status).toBe(400)
    const a = await post(`/api/v1/ventures/${w.ventureA}/tasks`, body, e, {
      'idempotency-key': 'api-idem-key-0003',
    })
    const b = await post(`/api/v1/ventures/${w.ventureA}/tasks`, body, e, {
      'idempotency-key': 'api-idem-key-0003',
    })
    expect([a.status, b.status]).toEqual([201, 200])
    expect(((await b.json()) as { replayed: boolean }).replayed).toBe(true)
  })
  it('org-wide audit and approvals are founder-only; scoped audit needs audit:read', async () => {
    const e = await login(w.execId)
    expect((await get('/api/v1/audit', e)).status).toBe(403)
    expect((await get('/api/v1/approvals', e)).status).toBe(403)
    expect((await get('/api/v1/controls', e)).status).toBe(403)
    expect((await get(`/api/v1/audit?ventureId=${w.ventureA}`, e)).status).toBe(200)
    expect((await get(`/api/v1/audit?ventureId=${w.ventureB}`, e)).status).toBe(403)
    const aud = await login(w.auditorId)
    expect((await get(`/api/v1/audit?ventureId=${w.ventureA}`, aud)).status).toBe(200)
    expect((await get('/api/v1/audit/verify', aud)).status).toBe(200)
    expect((await get('/api/v1/audit/verify', e)).status).toBe(403)
  })
  it('only the human founder can decide approvals and pause; executives cannot approve their own request', async () => {
    const f = await login(w.founderId)
    const e = await login(w.execId)
    const list = (
      (await (await get('/api/v1/approvals?status=submitted', f)).json()) as {
        approvals: Array<{ id: string; payload_preview: string; payload_hash: string }>
      }
    ).approvals
    expect(list.length).toBe(1)
    expect(list[0]!.payload_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(list[0])).not.toContain('nonce')
    expect(
      (await post(`/api/v1/approvals/${list[0]!.id}/decision`, { decision: 'approved' }, e)).status,
    ).toBe(403)
    expect((await post(`/api/v1/approvals/${list[0]!.id}/decision`, { decision: 'maybe' }, f)).status).toBe(
      400,
    )
    expect(
      (await post(`/api/v1/approvals/${list[0]!.id}/decision`, { decision: 'approved', reason: 'ok' }, f))
        .status,
    ).toBe(200)
    expect(
      (await post(`/api/v1/approvals/${list[0]!.id}/decision`, { decision: 'rejected' }, f)).status,
    ).toBe(409)
    expect((await post('/api/v1/controls/pause', { scope: 'global', active: true }, e)).status).toBe(403)
  })
  it('kill switch from the API halts task dispatch and shows in the cockpit', async () => {
    const f = await login(w.founderId)
    expect(
      (
        await post(
          '/api/v1/controls/pause',
          { scope: 'venture', ventureId: w.ventureA, active: true, reason: 'drill' },
          f,
        )
      ).status,
    ).toBe(200)
    const tasks = (
      (await (await get(`/api/v1/ventures/${w.ventureA}/tasks?status=ready`, f)).json()) as {
        tasks: Array<{ id: string }>
      }
    ).tasks
    const r = await post(`/api/v1/tasks/${tasks[0]!.id}/dispatch`, {}, f)
    expect(r.status).toBe(423)
    const c = (await (await get('/api/v1/cockpit', f)).json()) as {
      ventures: Array<{ venture: { id: string }; halted: boolean }>
    }
    expect(c.ventures.find((v) => v.venture.id === w.ventureA)!.halted).toBe(true)
    expect(c.ventures.find((v) => v.venture.id === w.ventureB)!.halted).toBe(false)
  })
  it('registry is visible to executives but exposes no secret values; members are denied', async () => {
    const e = await login(w.execId)
    const j = JSON.stringify(await (await get('/api/v1/registry', e)).json())
    expect(j).toContain('mock-search')
    expect(j).not.toMatch(/config_ref"\s*:\s*"/)
    expect((await get('/api/v1/registry', await login(w.memberId))).status).toBe(403)
  })
  it('organization view exposes the 17 domains and role contracts to non-members only', async () => {
    const j = (await (await get('/api/v1/organization', await login(w.execId))).json()) as {
      departments: unknown[]
      roles: Array<{ code: string }>
    }
    expect(j.departments.length).toBe(17)
    expect(j.roles.map((r) => r.code)).toContain('ai_cfo')
    expect((await get('/api/v1/organization', await login(w.memberId))).status).toBe(403)
  })
  it('audit verification passes over the whole seeded chain', async () => {
    const j = (await (await get('/api/v1/audit/verify', await login(w.founderId))).json()) as {
      ok: boolean
      checked: number
    }
    expect(j.ok).toBe(true)
    expect(j.checked).toBeGreaterThan(10)
  })
})

describe('M8 regression: abuse and hygiene', () => {
  it('bounds authenticated reads so denied-access audit events cannot flood the ledger', async () => {
    const m = await login(w.memberId)
    let limited = false
    for (let i = 0; i < 650; i++) {
      const r = await get(`/api/v1/ventures/${w.ventureA}`, m)
      if (r.status === 429) {
        limited = true
        break
      }
    }
    expect(limited).toBe(true)
    const n = await db
      .prepare("SELECT COUNT(*) AS n FROM audit_events WHERE decision = 'deny' AND actor_id = ?")
      .bind(w.memberId)
      .first<{ n: number }>()
    expect(n!.n).toBeLessThanOrEqual(601)
  })
})

describe('M8 regression: aggregates never cross venture boundaries', () => {
  it('there is no cross-venture aggregate endpoint, and the cockpit totals are scoped to granted ventures', async () => {
    const e = await login(w.execId)
    const j = (await (await get('/api/v1/cockpit', e)).json()) as {
      ventures: Array<{ venture: { id: string } }>
      pendingApprovals: number
    }
    expect(j.ventures.map((v) => v.venture.id)).toEqual([w.ventureA])
    expect(j.pendingApprovals).toBe(0) // org-wide approval count is founder-only
    for (const p of ['/api/v1/aggregate', '/api/v1/portfolio', '/api/v1/usage'])
      expect((await get(p, e)).status).toBe(404)
    const aud = await login(w.auditorId)
    const aj = (await (await get('/api/v1/cockpit', aud)).json()) as {
      ventures: Array<{ venture: { id: string }; tasks: Record<string, number> }>
    }
    expect(aj.ventures.map((v) => v.venture.id)).toEqual([w.ventureA])
  })
})
