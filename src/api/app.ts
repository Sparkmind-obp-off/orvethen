import { Hono, type Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { authorizeVenture } from '../domain/access'
import { decideApproval, listApprovals } from '../domain/approvals'
import { verifyAuditChain } from '../domain/audit'
import {
  commandCenter,
  listAudit,
  listRuns,
  organizationOverview,
  presentApproval,
  ventureWorkspace,
} from '../domain/cockpit'
import { listControls, setKillSwitch } from '../domain/controls'
import { seedDemoWorkspace } from '../domain/demo-seed'
import { listRegistry } from '../domain/registry'
import { cancel, createTask, dispatch, getTask, listTasks, markReady, type TaskStatus } from '../domain/tasks'
import { createVenture, grantVenturePermissions, revokeVentureGrant } from '../domain/ventures'
import {
  cancelMockRun,
  listAssignments,
  listGrants,
  listPrincipals,
  myPermissions,
  requestRunApproval,
  resumeMockRun,
  runDetail,
  scenarioCatalog,
  startMockRun,
  workforceOptions,
} from '../domain/flows'
import { assignReviewer, assignTask, unassignTask } from '../domain/workforce'
import type { IntegrityGuard } from '../audit-anchor/guard'
import { principalForIdentity } from '../identity/binding'
import type { IdentityProvider } from '../identity/types'
import { requireFounder, resolveCtx, type Ctx } from '../lib/context'
import { systemClock, type Clock, type Db } from '../lib/db'
import { AppError } from '../lib/errors'
import { createD1Limiter, type RateLimiter } from '../lib/rate-limit'
import { newId } from '../lib/ids'
import { signSession, verifySession, SESSION_TTL_SECONDS } from './session'

export interface AppConfig {
  db: Db
  clock?: Clock
  sessionSecret?: string
  /** Local-only synthetic login. Additionally restricted to loopback hosts at request time. Ignored when `identity` is set. */
  devAuth?: boolean
  /**
   * Production identity. When present the app is in production mode: every request except /health must carry a
   * valid upstream identity, the cookie/dev-login path is disabled, and dev routes do not exist.
   */
  identity?: IdentityProvider
  /** Defaults to the D1-backed cross-isolate limiter. Tests may inject a stub. */
  limiter?: RateLimiter
  /** External audit-anchor integrity guard. When set, consequential writes are refused if the chain is not trustworthy. */
  integrity?: IntegrityGuard
  assets?: { fetch(req: Request): Promise<Response> }
}

type Vars = { ctx: Ctx; requestId: string; principalId?: string }
const COOKIE = 'orv_session'
const MAX_BODY = 64 * 1024
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0'])

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ')

async function readJson(c: Context): Promise<unknown> {
  const len = Number(c.req.header('content-length') ?? 0)
  if (len > MAX_BODY) throw new AppError('validation_failed', 'Request body too large')
  const ct = c.req.header('content-type') ?? ''
  if (!ct.toLowerCase().startsWith('application/json'))
    throw new AppError('validation_failed', 'Content-Type must be application/json')
  const text = await c.req.text()
  if (text.length > MAX_BODY) throw new AppError('validation_failed', 'Request body too large')
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    throw new AppError('validation_failed', 'Malformed JSON')
  }
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

export function createApp(cfg: AppConfig) {
  const clock = cfg.clock ?? systemClock
  const limiter = cfg.limiter ?? createD1Limiter(cfg.db, clock, { salt: cfg.sessionSecret ?? '' })
  /**
   * Enforce a limit. Fail-closed (503) when the limiter storage cannot decide and `failClosed` is set, which is
   * the case for every state-changing request and for login. Reads fail open (logged): a storage outage must not
   * lock the founder out of viewing state, and any read that would append audit evidence needs D1 anyway.
   */
  const enforce = async (
    scope: string,
    subject: string,
    max: number,
    windowMs: number,
    failClosed: boolean,
  ): Promise<void> => {
    let d: Awaited<ReturnType<RateLimiter['hit']>>
    try {
      d = await limiter.hit(scope, subject, max, windowMs)
    } catch {
      if (failClosed) throw new AppError('unavailable', 'Temporarily unavailable', { retryable: true })
      console.error('rate_limiter_unavailable', scope)
      return
    }
    if (!d.allowed)
      throw new AppError('rate_limited', 'Too many requests', {
        retryable: true,
        details: { retry_after_seconds: d.retryAfterSeconds },
      })
  }
  const app = new Hono<{ Variables: Vars }>()

  app.use('*', async (c, next) => {
    c.set('requestId', newId('req', clock()))
    await next()
    c.header('Content-Security-Policy', CSP)
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('X-Frame-Options', 'DENY')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    c.header('Cross-Origin-Opener-Policy', 'same-origin')
    if (new URL(c.req.url).protocol === 'https:')
      c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store')
  })

  app.onError((err, c) => {
    const requestId = c.get('requestId')
    if (err instanceof AppError) {
      return c.json(
        {
          error: {
            code: err.code,
            message: err.message,
            request_id: requestId,
            retryable: err.retryable,
            ...(err.details !== undefined ? { details: err.details } : {}),
          },
        },
        err.status as 400,
      )
    }
    // Never leak internals; the request id correlates with server logs.
    console.error(`[${requestId}] unhandled`, err instanceof Error ? err.message : 'error')
    return c.json(
      { error: { code: 'internal', message: 'Internal error', request_id: requestId, retryable: false } },
      500,
    )
  })

  /** Minimal, non-sensitive liveness. Reveals nothing about configuration, account or database. */
  app.get('/health', (c) => c.json({ status: 'ok' }))

  /* ---------- Production identity gate: defence in depth behind Cloudflare Access ---------- */
  if (cfg.identity) {
    const idp = cfg.identity
    app.use('*', async (c, next) => {
      if (c.req.path === '/health') return next()
      const r = await idp.authenticate(c.req.raw)
      if (!r.ok) {
        if (r.reason === 'email_not_allowed') throw new AppError('forbidden', 'Access denied')
        throw new AppError('unauthenticated', 'Sign in required')
      }
      if (c.req.path.startsWith('/api/')) {
        c.set('principalId', await principalForIdentity(cfg.db, clock, r.identity, c.get('requestId')))
      }
      await next()
    })
  }

  /* ---------- CSRF + origin defense for every state-changing API request ---------- */
  app.use('/api/*', async (c, next) => {
    const m = c.req.method
    if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') {
      if (c.req.header('x-orvethen-csrf') !== '1') throw new AppError('forbidden', 'Missing CSRF header')
      const origin = c.req.header('origin')
      if (origin && new URL(origin).host !== new URL(c.req.url).host)
        throw new AppError('forbidden', 'Cross-origin request rejected')
      const fetchSite = c.req.header('sec-fetch-site')
      if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')
        throw new AppError('forbidden', 'Cross-site request rejected')
    }
    await next()
  })

  const devAllowed = (c: Context) =>
    !cfg.identity && cfg.devAuth === true && LOOPBACK.has(new URL(c.req.url).hostname)

  /* ---------- Local synthetic login (never active off loopback) ---------- */
  app.get('/api/v1/dev/personas', async (c) => {
    if (!devAllowed(c)) throw new AppError('not_found', 'Not found')
    const { results } = await cfg.db
      .prepare(
        "SELECT p.id, p.display_name AS name, m.role FROM principals p JOIN memberships m ON m.principal_id = p.id JOIN organizations o ON o.id = p.organization_id WHERE o.is_demo = 1 AND o.name = 'Demo OPC (synthetic)' ORDER BY p.created_at, p.rowid",
      )
      .all<{ id: string; name: string; role: string }>()
    return c.json({ demo: true, personas: results })
  })
  app.post('/api/v1/dev/seed', async (c) => {
    if (!devAllowed(c)) throw new AppError('not_found', 'Not found')
    const n = await cfg.db.prepare('SELECT COUNT(*) AS n FROM organizations').first<{ n: number }>()
    if ((n?.n ?? 0) > 0) return c.json({ seeded: false })
    await seedDemoWorkspace(cfg.db, clock)
    return c.json({ seeded: true })
  })
  app.post('/api/v1/dev/login', async (c) => {
    if (!devAllowed(c)) throw new AppError('not_found', 'Not found')
    await enforce('login', c.req.header('cf-connecting-ip') ?? 'local', 30, 60_000, true)
    if (!cfg.sessionSecret) throw new AppError('internal', 'Session secret not configured')
    const principalId = str(obj(await readJson(c)).principalId)
    await resolveCtx(cfg.db, clock, principalId, c.get('requestId')) // must be a real active principal
    const demo = await cfg.db
      .prepare(
        'SELECT 1 AS ok FROM principals p JOIN organizations o ON o.id = p.organization_id WHERE p.id = ? AND o.is_demo = 1',
      )
      .bind(principalId)
      .first()
    if (!demo) throw new AppError('forbidden', 'Dev login is limited to synthetic demo principals')
    const token = await signSession(cfg.sessionSecret, principalId, clock())
    setCookie(c, COOKIE, token, {
      httpOnly: true,
      sameSite: 'Strict',
      secure: new URL(c.req.url).protocol === 'https:',
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
    })
    return c.json({ ok: true })
  })
  app.post('/api/v1/logout', (c) => {
    deleteCookie(c, COOKIE, { path: '/' })
    return c.json({ ok: true })
  })

  /* ---------- Authentication: signature + expiry, then the DB is the authority for role/scope ---------- */
  app.use('/api/v1/*', async (c, next) => {
    const p = c.req.path
    if (p.startsWith('/api/v1/dev/') || p === '/api/v1/logout') return next()
    let pid = c.get('principalId')
    if (!cfg.identity) {
      const session = await verifySession(cfg.sessionSecret, getCookie(c, COOKIE), clock())
      if (!session) throw new AppError('unauthenticated', 'Sign in required')
      pid = session.pid
    }
    if (!pid) throw new AppError('unauthenticated', 'Sign in required')
    const ctx = await resolveCtx(cfg.db, clock, pid, c.get('requestId'))
    const writing = c.req.method !== 'GET' && c.req.method !== 'HEAD'
    // One D1 write per request: writes and reads use separate buckets. Reads are bounded too, because denied
    // reads append audit events and unbounded reads would let a low-privilege user flood the ledger.
    if (writing) await enforce('w', ctx.principalId, 120, 60_000, true)
    else await enforce('r', ctx.principalId, 600, 60_000, false)
    if (writing && cfg.integrity) {
      // Consequential operations require a trustworthy audit chain: refuse (423) on detected rewrite,
      // unreachable anchor, or production with no anchor and no recorded risk acceptance.
      const state = await cfg.integrity.check(ctx.orgId)
      if (!cfg.integrity.allowsConsequential(state))
        throw new AppError('integrity_lock', 'Writes are locked: audit integrity cannot be confirmed', {
          retryable: state.status === 'unavailable',
          details: { integrity: state.status },
        })
    }
    c.set('ctx', ctx)
    await next()
    if (writing && cfg.integrity && c.res.status < 400) {
      const p = cfg.integrity.publishIfDue(ctx.orgId)
      try {
        c.executionCtx.waitUntil(p)
      } catch {
        await p // no execution context (tests / local): run inline, never throws
      }
    }
  })

  const ctxOf = (c: Context<{ Variables: Vars }>) => c.get('ctx')

  app.get('/api/v1/me', async (c) => {
    const x = ctxOf(c)
    const p = await cfg.db
      .prepare('SELECT display_name AS name FROM principals WHERE id = ?')
      .bind(x.principalId)
      .first<{ name: string }>()
    const org = await cfg.db
      .prepare('SELECT name, is_demo FROM organizations WHERE id = ?')
      .bind(x.orgId)
      .first<{ name: string; is_demo: number }>()
    return c.json({
      principalId: x.principalId,
      name: p?.name,
      role: x.orgRole,
      actorType: x.actorType,
      organization: org?.name,
      demo: org?.is_demo === 1,
      mode: cfg.identity ? 'production' : 'local',
    })
  })

  app.get('/api/v1/cockpit', async (c) => c.json(await commandCenter(ctxOf(c))))
  app.get('/api/v1/organization', async (c) => c.json(await organizationOverview(ctxOf(c))))
  app.get('/api/v1/registry', async (c) => c.json(await listRegistry(ctxOf(c))))

  app.get('/api/v1/ventures/:id', async (c) => c.json(await ventureWorkspace(ctxOf(c), c.req.param('id'))))
  app.post('/api/v1/ventures', async (c) => c.json(await createVenture(ctxOf(c), await readJson(c)), 201))

  app.get('/api/v1/ventures/:id/tasks', async (c) =>
    c.json({
      tasks: await listTasks(
        ctxOf(c),
        c.req.param('id'),
        (c.req.query('status') as TaskStatus | undefined) || undefined,
      ),
    }),
  )
  app.post('/api/v1/ventures/:id/tasks', async (c) => {
    const key = c.req.header('idempotency-key') ?? ''
    const body = obj(await readJson(c))
    // Venture comes from the URL and is authorized server-side; any body-supplied ventureId is ignored.
    const { task, replayed } = await createTask(ctxOf(c), {
      ...body,
      ventureId: c.req.param('id'),
      idempotencyKey: key,
      actorCeiling: undefined,
    })
    return c.json({ task, replayed }, replayed ? 200 : 201)
  })
  app.get('/api/v1/tasks/:id', async (c) => c.json(await getTask(ctxOf(c), c.req.param('id'))))
  app.post('/api/v1/tasks/:id/ready', async (c) => c.json(await markReady(ctxOf(c), c.req.param('id'))))
  app.post('/api/v1/tasks/:id/dispatch', async (c) => c.json(await dispatch(ctxOf(c), c.req.param('id'))))
  app.post('/api/v1/tasks/:id/cancel', async (c) =>
    c.json(
      await cancel(ctxOf(c), c.req.param('id'), str(obj(await readJson(c)).reason) || 'cancelled by user'),
    ),
  )

  app.get('/api/v1/ventures/:id/runs', async (c) =>
    c.json({ runs: await listRuns(ctxOf(c), c.req.param('id')) }),
  )

  /* ---------- Grants (founder only; every mutation is server-authorized, atomic and audited) ---------- */
  app.get('/api/v1/principals', async (c) => c.json({ principals: await listPrincipals(ctxOf(c)) }))
  app.get('/api/v1/ventures/:id/grants', async (c) =>
    c.json({ grants: await listGrants(ctxOf(c), c.req.param('id')) }),
  )
  app.post('/api/v1/ventures/:id/grants', async (c) => {
    const b = obj(await readJson(c))
    // Venture comes from the URL only; a body-supplied ventureId is ignored.
    const r = await grantVenturePermissions(ctxOf(c), {
      principalId: b.principalId,
      permissions: b.permissions,
      expiresAt: b.expiresAt || undefined,
      ventureId: c.req.param('id'),
    })
    return c.json(r, 201)
  })
  app.post('/api/v1/grants/:id/revoke', async (c) => {
    await revokeVentureGrant(ctxOf(c), c.req.param('id'))
    return c.json({ ok: true })
  })

  app.get('/api/v1/ventures/:id/my-permissions', async (c) =>
    c.json({ permissions: await myPermissions(ctxOf(c), c.req.param('id')) }),
  )

  /* ---------- Workforce assignment ---------- */
  app.get('/api/v1/ventures/:id/workforce-options', async (c) =>
    c.json(await workforceOptions(ctxOf(c), c.req.param('id'))),
  )
  app.get('/api/v1/ventures/:id/assignments', async (c) =>
    c.json({ assignments: await listAssignments(ctxOf(c), c.req.param('id')) }),
  )
  app.post('/api/v1/tasks/:id/assign', async (c) => {
    const b = obj(await readJson(c))
    const role = str(b.roleCode)
    const cand = str(b.candidateId)
    if (!role || !cand) throw new AppError('validation_failed', 'roleCode and candidateId are required')
    const fn = b.assignmentRole === 'reviewer' ? assignReviewer : assignTask
    const r = await fn(ctxOf(c), c.req.param('id'), role, cand)
    return c.json({ assignmentId: r.assignmentId, instanceId: r.instance.id, reused: r.reused }, 201)
  })
  app.post('/api/v1/tasks/:id/unassign', async (c) => {
    const b = obj(await readJson(c))
    return c.json(
      await unassignTask(
        ctxOf(c),
        c.req.param('id'),
        b.assignmentRole === 'reviewer' ? 'reviewer' : 'assignee',
      ),
    )
  })

  /* ---------- Bounded MOCK runs (no live provider can be reached) ---------- */
  app.get('/api/v1/run-scenarios', (c) => c.json({ scenarios: scenarioCatalog(), live: false }))
  app.post('/api/v1/tasks/:id/runs', async (c) => {
    const b = obj(await readJson(c))
    const run = await startMockRun(ctxOf(c), { taskId: c.req.param('id'), scenario: str(b.scenario) })
    return c.json(await runDetail(ctxOf(c), run.id), 201)
  })
  app.get('/api/v1/runs/:id', async (c) => c.json(await runDetail(ctxOf(c), c.req.param('id'))))
  app.post('/api/v1/runs/:id/request-approval', async (c) => {
    const a = await requestRunApproval(ctxOf(c), c.req.param('id'))
    return c.json(presentApproval(a), 201)
  })
  app.post('/api/v1/runs/:id/resume', async (c) => {
    const b = obj(await readJson(c))
    const key = c.req.header('idempotency-key') ?? ''
    await resumeMockRun(ctxOf(c), c.req.param('id'), str(b.approvalId), key)
    return c.json(await runDetail(ctxOf(c), c.req.param('id')))
  })
  app.post('/api/v1/runs/:id/cancel', async (c) => {
    const b = obj(await readJson(c))
    await cancelMockRun(ctxOf(c), c.req.param('id'), str(b.reason).slice(0, 80) || 'cancelled by user')
    return c.json(await runDetail(ctxOf(c), c.req.param('id')))
  })

  app.get('/api/v1/approvals', async (c) => {
    const status = c.req.query('status')
    const rows = await listApprovals(ctxOf(c), status as never)
    return c.json({ approvals: rows.map(presentApproval) })
  })
  app.post('/api/v1/approvals/:id/decision', async (c) => {
    const b = obj(await readJson(c))
    const decision = b.decision === 'approved' || b.decision === 'rejected' ? b.decision : null
    if (!decision) throw new AppError('validation_failed', 'decision must be approved or rejected')
    const row = await decideApproval(
      ctxOf(c),
      c.req.param('id'),
      decision,
      str(b.reason).slice(0, 500) || decision,
    )
    return c.json(presentApproval(row))
  })

  app.get('/api/v1/controls', async (c) => {
    if (ctxOf(c).orgRole !== 'founder') throw new AppError('forbidden', 'Founder required')
    return c.json({ controls: await listControls(ctxOf(c)) })
  })
  app.post('/api/v1/controls/pause', async (c) => {
    const b = obj(await readJson(c))
    const scope = b.scope === 'venture' ? 'venture' : 'global'
    await setKillSwitch(
      ctxOf(c),
      scope,
      scope === 'venture' ? str(b.ventureId) : null,
      b.active !== false,
      str(b.reason).slice(0, 300) || 'founder control',
    )
    return c.json({ ok: true })
  })

  app.get('/api/v1/audit', async (c) => {
    const before = Number(c.req.query('beforeSeq') ?? '')
    const rows = await listAudit(ctxOf(c), {
      ventureId: c.req.query('ventureId') || undefined,
      limit: Number(c.req.query('limit') ?? 50),
      beforeSeq: Number.isFinite(before) && before > 0 ? before : undefined,
    })
    return c.json({ events: rows })
  })
  app.get('/api/v1/audit/verify', async (c) => c.json(await verifyAuditChain(ctxOf(c))))
  app.get('/api/v1/audit/anchor', async (c) => {
    const x = ctxOf(c)
    if (x.orgRole !== 'founder' && x.orgRole !== 'auditor')
      throw new AppError('forbidden', 'Auditor or founder required')
    if (!cfg.integrity) return c.json({ status: 'disabled' })
    return c.json(await cfg.integrity.check(x.orgId, true))
  })
  app.post('/api/v1/audit/anchor/publish', async (c) => {
    const x = ctxOf(c)
    requireFounder(x)
    if (!cfg.integrity) throw new AppError('validation_failed', 'No audit anchor configured')
    return c.json(await cfg.integrity.publishNow(x.orgId))
  })

  app.get('/api/v1/ventures/:id/authorize-check', async (c) => {
    const v = await authorizeVenture(ctxOf(c), c.req.param('id'), 'venture:read')
    return c.json({ ventureId: v.id })
  })

  app.notFound(async (c) => {
    if (c.req.path.startsWith('/api/'))
      return c.json(
        {
          error: {
            code: 'not_found',
            message: 'Not found',
            request_id: c.get('requestId'),
            retryable: false,
          },
        },
        404,
      )
    if (cfg.assets) return cfg.assets.fetch(c.req.raw)
    return c.text('Not found', 404)
  })
  return app
}
