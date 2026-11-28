import { beforeEach, describe, expect, it } from 'vitest'
import { authorizeVenture, listAuthorizedVentures } from '../src/domain/access'
import { verifyAuditChain } from '../src/domain/audit'
import { seedDemo, type DemoSeed } from '../src/domain/fixtures'
import {
  createRole,
  ensureDepartments,
  grantSharedService,
  hasActiveSharedService,
  listRoles,
  revokeSharedService,
} from '../src/domain/organization'
import { createVenture, grantVenturePermissions, revokeVentureGrant } from '../src/domain/ventures'
import { resolveCtx, type Ctx } from '../src/lib/context'
import type { Db } from '../src/lib/db'
import { createTestDb } from './helpers'

let db: Db
let now = new Date('2026-11-28T10:00:00.000Z')
const clock = () => now
let s: DemoSeed
const ctxFor = (pid: string) => resolveCtx(db, clock, pid, 'req_test')

beforeEach(async () => {
  now = new Date('2026-11-28T10:00:00.000Z')
  db = createTestDb()
  s = await seedDemo(db, clock)
})

describe('M1 tenant isolation', () => {
  it('allows founder access to own-org ventures', async () => {
    const f = await ctxFor(s.founderId)
    expect((await authorizeVenture(f, s.ventureA, 'venture:read')).id).toBe(s.ventureA)
    expect((await listAuthorizedVentures(f)).length).toBe(2)
  })

  it('denies non-founder without grant (same-venture needs explicit grant)', async () => {
    const m = await ctxFor(s.memberId)
    await expect(authorizeVenture(m, s.ventureA, 'venture:read')).rejects.toMatchObject({ code: 'forbidden' })
    expect(await listAuthorizedVentures(m)).toEqual([])
  })

  it('allows same-venture access after grant and denies cross-venture', async () => {
    const f = await ctxFor(s.founderId)
    await grantVenturePermissions(f, {
      principalId: s.memberId,
      ventureId: s.ventureA,
      permissions: ['venture:read', 'task:read'],
    })
    const m = await ctxFor(s.memberId)
    await expect(authorizeVenture(m, s.ventureA, 'task:read')).resolves.toBeTruthy()
    await expect(authorizeVenture(m, s.ventureB, 'venture:read')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(authorizeVenture(m, s.ventureA, 'task:execute')).rejects.toMatchObject({ code: 'forbidden' }) // privilege escalation
    expect((await listAuthorizedVentures(m)).map((v) => v.id)).toEqual([s.ventureA])
  })

  it('denies missing tenant context', async () => {
    const f = await ctxFor(s.founderId)
    await expect(authorizeVenture(f, undefined, 'venture:read')).rejects.toMatchObject({
      code: 'validation_failed',
    })
    await expect(authorizeVenture(f, '', 'venture:read')).rejects.toMatchObject({ code: 'validation_failed' })
  })

  it('treats a venture id from another organization as not found (IDOR)', async () => {
    const other = await ctxFor(s.otherFounderId)
    await expect(authorizeVenture(other, s.ventureA, 'venture:read')).rejects.toMatchObject({
      code: 'not_found',
    })
    expect(await listAuthorizedVentures(other)).toEqual([])
  })

  it('rejects expired and revoked grants', async () => {
    const f = await ctxFor(s.founderId)
    const g = await grantVenturePermissions(f, {
      principalId: s.memberId,
      ventureId: s.ventureA,
      permissions: ['venture:read'],
      expiresAt: '2026-11-28T11:00:00.000Z',
    })
    const m = await ctxFor(s.memberId)
    await expect(authorizeVenture(m, s.ventureA, 'venture:read')).resolves.toBeTruthy()
    now = new Date('2026-11-28T11:00:01.000Z')
    await expect(authorizeVenture(m, s.ventureA, 'venture:read')).rejects.toMatchObject({ code: 'forbidden' })
    now = new Date('2026-11-28T10:00:00.000Z')
    const g2 = await grantVenturePermissions(f, {
      principalId: s.memberId,
      ventureId: s.ventureB,
      permissions: ['venture:read'],
    })
    await expect(authorizeVenture(m, s.ventureB, 'venture:read')).resolves.toBeTruthy()
    await revokeVentureGrant(f, g2.id)
    await expect(authorizeVenture(m, s.ventureB, 'venture:read')).rejects.toMatchObject({ code: 'forbidden' })
    expect(g.id).not.toBe(g2.id)
  })

  it('blocks non-founders from administering ventures, grants and roles', async () => {
    const e = await ctxFor(s.execId)
    await expect(createVenture(e, { slug: 'x-venture', name: 'X' })).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(
      grantVenturePermissions(e, {
        principalId: s.memberId,
        ventureId: s.ventureA,
        permissions: ['venture:read'],
      }),
    ).rejects.toMatchObject({ code: 'forbidden' })
    await expect(
      createRole(e, {
        code: 'ai_cto',
        title: 'AI CTO',
        tier: 'executive',
        mandate: 'Own technical direction',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('an agent principal never inherits founder bypass', async () => {
    const f = await ctxFor(s.founderId)
    const agentCtx: Ctx = { ...f, actorType: 'agent', actorInstanceId: 'agi_test' }
    await expect(authorizeVenture(agentCtx, s.ventureA, 'venture:read')).rejects.toMatchObject({
      code: 'forbidden',
    })
  })

  it('denies unknown principals', async () => {
    await expect(ctxFor('prn_nope')).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it('rejects grants to principals of other organizations', async () => {
    const f = await ctxFor(s.founderId)
    await expect(
      grantVenturePermissions(f, {
        principalId: s.otherFounderId,
        ventureId: s.ventureA,
        permissions: ['venture:read'],
      }),
    ).rejects.toMatchObject({ code: 'not_found' })
  })

  it('writes a verifiable hash-chained audit log and detects tampering is blocked', async () => {
    const f = await ctxFor(s.founderId)
    await createVenture(f, { slug: 'gamma', name: 'Gamma', isDemo: true })
    const r = await verifyAuditChain(f)
    expect(r.ok).toBe(true)
    expect(r.checked).toBeGreaterThan(0)
    await expect(
      db.prepare('UPDATE audit_events SET action = ? WHERE seq = 1').bind('tamper').run(),
    ).rejects.toThrow(/append-only/)
    await expect(db.prepare('DELETE FROM audit_events').run()).rejects.toThrow(/append-only/)
  })
})

describe('M1 organization, roles, shared services', () => {
  it('seeds exactly the 17 functional domains idempotently', async () => {
    const f = await ctxFor(s.founderId)
    await ensureDepartments(f)
    await ensureDepartments(f)
    const r = await db
      .prepare('SELECT COUNT(*) AS n FROM departments WHERE organization_id = ?')
      .bind(s.orgId)
      .first<{ n: number }>()
    expect(r!.n).toBe(17)
  })

  it('validates role contracts and defaults to the least authority', async () => {
    const f = await ctxFor(s.founderId)
    await ensureDepartments(f)
    const role = await createRole(f, {
      code: 'market_researcher',
      title: 'Market Researcher',
      tier: 'professional',
      departmentCode: 'research',
      mandate: 'Understand market size and dynamics',
      competencies: [{ code: 'market_analysis', minimumLevel: 3 }],
    })
    expect(role.authority_ceiling).toBe('A1')
    await expect(
      createRole(f, { code: 'bad', title: 'Bad', tier: 'professional', mandate: 'short' }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    await expect(
      createRole(f, {
        code: 'a4_role',
        title: 'A4',
        tier: 'professional',
        mandate: 'Attempts A4 ceiling',
        authorityCeiling: 'A4',
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    await expect(
      createRole(f, {
        code: 'self_rev',
        title: 'S',
        tier: 'professional',
        mandate: 'Reviews itself badly',
        reviewerRoleCode: 'self_rev',
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    await expect(
      createRole(f, {
        code: 'market_researcher',
        title: 'Dup',
        tier: 'professional',
        mandate: 'Duplicate role code here',
      }),
    ).rejects.toMatchObject({ code: 'conflict' })
  })

  it('role catalog is not readable by plain members', async () => {
    const m = await ctxFor(s.memberId)
    await expect(listRoles(m)).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('shared-service grants are explicit and revocable', async () => {
    const f = await ctxFor(s.founderId)
    const role = await createRole(f, {
      code: 'ai_cfo',
      title: 'AI CFO',
      tier: 'executive',
      mandate: 'Own financial planning and controls',
    })
    expect(await hasActiveSharedService(f, s.ventureA, role.id)).toBe(false)
    const g = await grantSharedService(f, {
      ventureId: s.ventureA,
      roleCode: 'ai_cfo',
      scope: 'budget review',
    })
    expect(await hasActiveSharedService(f, s.ventureA, role.id)).toBe(true)
    expect(await hasActiveSharedService(f, s.ventureB, role.id)).toBe(false)
    await revokeSharedService(f, g.id)
    expect(await hasActiveSharedService(f, s.ventureA, role.id)).toBe(false)
  })
})
