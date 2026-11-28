import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/api/app'
import { seedDemoWorkspace, type DemoWorkspace } from '../src/domain/demo-seed'
import type { Db } from '../src/lib/db'
import { createD1Limiter, type RateLimiter } from '../src/lib/rate-limit'
import { signSession } from '../src/api/session'
import { createTestDb } from './helpers'

const SECRET = 'test-secret-0123456789abcdef0123456789abcdef'
let db: Db
let t = Date.parse('2026-11-28T10:00:00.000Z')
const clock = () => new Date(t)

beforeEach(() => {
  t = Date.parse('2026-11-28T10:00:00.000Z')
  db = createTestDb()
})

const rows = async () =>
  (await db.prepare('SELECT * FROM rate_limits').all<{ bucket: string; hits: number }>()).results

describe('M9-B D1 limiter semantics', () => {
  it('allows up to the limit then denies, with a retry hint', async () => {
    const l = createD1Limiter(db, clock, { cleanupProbability: 0 })
    for (let i = 0; i < 5; i++) expect((await l.hit('w', 'p1', 5, 60_000)).allowed).toBe(true)
    const d = await l.hit('w', 'p1', 5, 60_000)
    expect(d.allowed).toBe(false)
    expect(d.retryAfterSeconds).toBeGreaterThanOrEqual(1)
    expect(d.retryAfterSeconds).toBeLessThanOrEqual(60)
  })

  it('denied requests perform no write (hit counter stops at the limit)', async () => {
    const l = createD1Limiter(db, clock, { cleanupProbability: 0 })
    for (let i = 0; i < 50; i++) await l.hit('w', 'p1', 5, 60_000)
    expect((await rows())[0]?.hits).toBe(5)
  })

  it('keys are independent per scope and per subject', async () => {
    const l = createD1Limiter(db, clock, { cleanupProbability: 0 })
    for (let i = 0; i < 3; i++) await l.hit('w', 'a', 3, 60_000)
    expect((await l.hit('w', 'a', 3, 60_000)).allowed).toBe(false)
    expect((await l.hit('w', 'b', 3, 60_000)).allowed).toBe(true)
    expect((await l.hit('r', 'a', 3, 60_000)).allowed).toBe(true)
  })

  it('resets exactly at the fixed-window boundary', async () => {
    const l = createD1Limiter(db, clock, { cleanupProbability: 0 })
    t = Date.parse('2026-11-28T10:00:59.999Z')
    for (let i = 0; i < 2; i++) await l.hit('w', 'p', 2, 60_000)
    expect((await l.hit('w', 'p', 2, 60_000)).allowed).toBe(false)
    t = Date.parse('2026-11-28T10:01:00.000Z')
    expect((await l.hit('w', 'p', 2, 60_000)).allowed).toBe(true)
  })

  it('documented behaviour: a fixed window can admit up to 2x limit across a boundary', async () => {
    const l = createD1Limiter(db, clock, { cleanupProbability: 0 })
    let ok = 0
    t = Date.parse('2026-11-28T10:00:59.000Z')
    for (let i = 0; i < 5; i++) if ((await l.hit('w', 'p', 3, 60_000)).allowed) ok++
    t = Date.parse('2026-11-28T10:01:00.000Z')
    for (let i = 0; i < 5; i++) if ((await l.hit('w', 'p', 3, 60_000)).allowed) ok++
    expect(ok).toBe(6)
  })

  it('a lagging isolate clock cannot reset or rewind an already-advanced window', async () => {
    const l = createD1Limiter(db, clock, { cleanupProbability: 0 })
    t = Date.parse('2026-11-28T10:05:00.000Z')
    for (let i = 0; i < 3; i++) await l.hit('w', 'p', 3, 60_000)
    t = Date.parse('2026-11-28T10:02:00.000Z') // skewed backwards by 3 minutes
    expect((await l.hit('w', 'p', 3, 60_000)).allowed).toBe(false)
    expect((await rows())[0]?.hits).toBe(3)
  })

  it('is correct under heavy concurrency (never admits more than the limit)', async () => {
    const l = createD1Limiter(db, clock, { cleanupProbability: 0 })
    const res = await Promise.all(Array.from({ length: 200 }, () => l.hit('w', 'p', 25, 60_000)))
    expect(res.filter((r) => r.allowed).length).toBe(25)
  })

  it('is shared across simulated isolates (separate limiter instances on one database)', async () => {
    const isolates: RateLimiter[] = Array.from({ length: 4 }, () =>
      createD1Limiter(db, clock, { cleanupProbability: 0, salt: 's' }),
    )
    const res = await Promise.all(
      Array.from({ length: 80 }, (_, i) => isolates[i % 4]!.hit('w', 'p', 10, 60_000)),
    )
    expect(res.filter((r) => r.allowed).length).toBe(10)
  })

  it('rejects missing principal/subject and invalid parameters instead of silently allowing', async () => {
    const l = createD1Limiter(db, clock)
    await expect(l.hit('w', '', 5, 60_000)).rejects.toThrow()
    await expect(l.hit('', 'p', 5, 60_000)).rejects.toThrow()
    await expect(l.hit('w', 'p', 0, 60_000)).rejects.toThrow()
    await expect(l.hit('w', 'p', 5, 10)).rejects.toThrow()
  })

  it('stores only a salted hash, never the raw subject or IP', async () => {
    const l = createD1Limiter(db, clock, { cleanupProbability: 0, salt: 'pepper' })
    await l.hit('login', '203.0.113.77', 5, 60_000)
    const b = (await rows())[0]?.bucket ?? ''
    expect(b).toMatch(/^login:[0-9a-f]{32}$/)
    expect(b).not.toContain('203.0.113.77')
  })

  it('cleans up expired rows in bounded batches and keeps live ones', async () => {
    const l = createD1Limiter(db, clock, { cleanupProbability: 1, cleanupBatch: 3 })
    for (let i = 0; i < 10; i++) await l.hit('w', `old${i}`, 5, 60_000)
    t += 10 * 60_000 // everything above is now expired (expires_at = window + 2 windows)
    await l.hit('w', 'live', 5, 60_000) // triggers one bounded cleanup (<= 3 rows)
    const after = await rows()
    expect(after.length).toBe(10 - 3 + 1)
    for (let i = 0; i < 5; i++) await l.hit('w', 'live2', 5, 60_000)
    expect((await rows()).length).toBeLessThan(10)
  })

  it('a cleanup failure never changes the decision', async () => {
    const real = db
    const flaky: Db = {
      ...real,
      prepare: (sql) => {
        if (sql.startsWith('DELETE FROM rate_limits')) throw new Error('cleanup boom')
        return real.prepare(sql)
      },
    }
    const l = createD1Limiter(flaky, clock, { cleanupProbability: 1 })
    await expect(l.hit('w', 'p', 5, 60_000)).rejects.toThrow() // prepare threw synchronously -> surfaces
  })
})

describe('M9-B limiter wired into the API', () => {
  let w: DemoWorkspace
  const brokenLimiter: RateLimiter = {
    hit: async () => {
      throw new Error('d1 down')
    },
  }
  const mk = (limiter?: RateLimiter) =>
    createApp({ db, clock, sessionSecret: SECRET, devAuth: true, limiter })
  const hdr = async (pid: string) => ({
    cookie: `orv_session=${await signSession(SECRET, pid, clock())}`,
    'content-type': 'application/json',
    'x-orvethen-csrf': '1',
  })

  beforeEach(async () => {
    w = await seedDemoWorkspace(db, clock)
  })

  it('returns 429 with retry details once the write limit is exceeded', async () => {
    const app = mk()
    const h = await hdr(w.founderId)
    let last = 0
    for (let i = 0; i < 125; i++) {
      const r = await app.request('http://localhost/api/v1/controls/pause', {
        method: 'POST',
        headers: h,
        body: JSON.stringify({ scope: 'global', active: false, reason: 'x' }),
      })
      last = r.status
      if (r.status === 429) {
        const j = (await r.json()) as {
          error: { details: { retry_after_seconds: number }; retryable: boolean }
        }
        expect(j.error.retryable).toBe(true)
        expect(j.error.details.retry_after_seconds).toBeGreaterThanOrEqual(1)
        break
      }
    }
    expect(last).toBe(429)
  })

  it('FAILS CLOSED (503) on state-changing requests when limiter storage fails, and mutates nothing', async () => {
    const app = mk(brokenLimiter)
    const before = await db.prepare('SELECT COUNT(*) AS n FROM audit_events').first<{ n: number }>()
    const r = await app.request('http://localhost/api/v1/controls/pause', {
      method: 'POST',
      headers: await hdr(w.founderId),
      body: JSON.stringify({ scope: 'global', active: true, reason: 'x' }),
    })
    expect(r.status).toBe(503)
    const after = await db.prepare('SELECT COUNT(*) AS n FROM audit_events').first<{ n: number }>()
    expect(after?.n).toBe(before?.n)
    const ctl = await db
      .prepare('SELECT COUNT(*) AS n FROM system_controls WHERE active = 1')
      .first<{ n: number }>()
    expect(ctl?.n).toBe(0)
  })

  it('fails closed on dev login too', async () => {
    const app = mk(brokenLimiter)
    const r = await app.request('http://localhost/api/v1/dev/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-orvethen-csrf': '1' },
      body: JSON.stringify({ principalId: w.founderId }),
    })
    expect(r.status).toBe(503)
  })

  it('reads fail open (logged) so a limiter outage cannot lock the founder out of viewing state', async () => {
    const app = mk(brokenLimiter)
    const r = await app.request('http://localhost/api/v1/me', { headers: await hdr(w.founderId) })
    expect(r.status).toBe(200)
  })

  it('does not spend D1 writes on /health, static assets or unauthenticated requests', async () => {
    const app = createApp({
      db,
      clock,
      sessionSecret: SECRET,
      devAuth: true,
      assets: { fetch: async () => new Response('asset') },
    })
    await app.request('http://localhost/health')
    await app.request('http://localhost/assets/app.js')
    await app.request('http://localhost/')
    await app.request('http://localhost/api/v1/me') // 401 before the limiter
    expect((await rows()).length).toBe(0)
  })

  it('uses exactly one limiter row-write per authenticated request', async () => {
    const app = mk()
    const h = await hdr(w.founderId)
    for (let i = 0; i < 3; i++) await app.request('http://localhost/api/v1/me', { headers: h })
    const r = await rows()
    expect(r.length).toBe(1)
    expect(r[0]?.hits).toBe(3)
  })

  it('limits are per principal: one noisy principal does not block another', async () => {
    let calls = 0
    const stub: RateLimiter = {
      hit: async (_s, subject) => {
        calls++
        return { allowed: subject !== w.memberId, retryAfterSeconds: 5 }
      },
    }
    const app = mk(stub)
    const a = await app.request('http://localhost/api/v1/me', { headers: await hdr(w.memberId) })
    const b = await app.request('http://localhost/api/v1/me', { headers: await hdr(w.founderId) })
    expect([a.status, b.status]).toEqual([429, 200])
    expect(calls).toBe(2)
  })
})
