import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/api/app'
import { loadConfig, type RawEnv } from '../src/config'
import { createAccessProvider } from '../src/identity/cloudflare-access'
import { seedDemoWorkspace, type DemoWorkspace } from '../src/domain/demo-seed'
import type { Db } from '../src/lib/db'
import worker from '../src/worker'
import { createTestDb } from './helpers'

const TEAM = 'orv-test.cloudflareaccess.com'
const AUD = 'a'.repeat(64)
const FOUNDER = 'founder@example.test'
const NOW = new Date('2026-11-28T10:00:00.000Z')
const nowSec = Math.floor(NOW.getTime() / 1000)
const clock = () => NOW

let priv: CryptoKey
let otherPriv: CryptoKey
let keys: ReturnType<typeof createLocalJWKSet>

beforeAll(async () => {
  const a = await generateKeyPair('RS256')
  const b = await generateKeyPair('RS256')
  priv = a.privateKey
  otherPriv = b.privateKey
  const jwk: JWK = { ...(await exportJWK(a.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
  keys = createLocalJWKSet({ keys: [jwk] })
})

interface Over {
  iss?: string
  aud?: string
  sub?: string | null
  email?: string | null
  exp?: number
  nbf?: number
  key?: CryptoKey
  type?: string
}
async function token(o: Over = {}): Promise<string> {
  const claims: Record<string, unknown> = { type: o.type ?? 'app' }
  if (o.email !== null) claims.email = o.email ?? FOUNDER
  const j = new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(o.iss ?? `https://${TEAM}`)
    .setAudience(o.aud ?? AUD)
    .setIssuedAt(nowSec)
    .setExpirationTime(o.exp ?? nowSec + 600)
  if (o.sub !== null) j.setSubject(o.sub ?? 'sub-founder-1')
  if (o.nbf !== undefined) j.setNotBefore(o.nbf)
  return j.sign(o.key ?? priv)
}

const provider = () =>
  createAccessProvider({ teamDomain: TEAM, audience: AUD, allowedEmails: [FOUNDER], clock, keys })
const reqWith = (t?: string) =>
  new Request('https://orvethen.biz.id/api/v1/me', { headers: t ? { 'cf-access-jwt-assertion': t } : {} })

describe('M9-A Cloudflare Access JWT validation', () => {
  it('accepts a correctly signed token for an allowlisted founder', async () => {
    const r = await provider().authenticate(reqWith(await token()))
    expect(r).toMatchObject({ ok: true, identity: { subject: 'sub-founder-1', email: FOUNDER } })
  })

  it('is case-insensitive on the allowlisted email', async () => {
    const r = await provider().authenticate(reqWith(await token({ email: 'Founder@Example.TEST' })))
    expect(r.ok).toBe(true)
  })

  it('rejects a missing header', async () => {
    expect(await provider().authenticate(reqWith())).toEqual({ ok: false, reason: 'missing_token' })
  })

  it('rejects garbage and an unsigned (alg none) token', async () => {
    expect((await provider().authenticate(reqWith('not.a.jwt'))).ok).toBe(false)
    const none = `${btoa('{"alg":"none"}')}.${btoa(JSON.stringify({ iss: `https://${TEAM}`, aud: AUD, sub: 'x', email: FOUNDER, exp: nowSec + 600 }))}.`
    expect((await provider().authenticate(reqWith(none))).ok).toBe(false)
  })

  it('rejects a token signed by a different key', async () => {
    expect((await provider().authenticate(reqWith(await token({ key: otherPriv })))).ok).toBe(false)
  })

  it('rejects wrong issuer, wrong audience, expired and not-yet-valid tokens', async () => {
    const p = provider()
    expect(
      (await p.authenticate(reqWith(await token({ iss: 'https://evil.cloudflareaccess.com' })))).ok,
    ).toBe(false)
    expect((await p.authenticate(reqWith(await token({ aud: 'b'.repeat(64) })))).ok).toBe(false)
    expect((await p.authenticate(reqWith(await token({ exp: nowSec - 3600 })))).ok).toBe(false)
    expect((await p.authenticate(reqWith(await token({ nbf: nowSec + 3600 })))).ok).toBe(false)
  })

  it('applies a bounded clock tolerance at the expiry edge', async () => {
    const p = provider()
    expect((await p.authenticate(reqWith(await token({ exp: nowSec - 10 })))).ok).toBe(true)
    expect((await p.authenticate(reqWith(await token({ exp: nowSec - 120 })))).ok).toBe(false)
  })

  it('rejects missing subject, missing email (service token) and non-app token types', async () => {
    const p = provider()
    expect((await p.authenticate(reqWith(await token({ sub: null })))).ok).toBe(false)
    expect((await p.authenticate(reqWith(await token({ email: null })))).ok).toBe(false)
    expect((await p.authenticate(reqWith(await token({ type: 'service' })))).ok).toBe(false)
  })

  it('rejects a validly signed identity that is not on the founder allowlist', async () => {
    const r = await provider().authenticate(reqWith(await token({ email: 'stranger@example.test' })))
    expect(r).toEqual({ ok: false, reason: 'email_not_allowed' })
  })

  it('an empty allowlist rejects everyone', async () => {
    const p = createAccessProvider({ teamDomain: TEAM, audience: AUD, allowedEmails: [], clock, keys })
    expect((await p.authenticate(reqWith(await token()))).ok).toBe(false)
  })

  it('fails closed when the key set cannot be resolved', async () => {
    const broken = (async () => {
      throw new Error('jwks unreachable')
    }) as never
    const p = createAccessProvider({
      teamDomain: TEAM,
      audience: AUD,
      allowedEmails: [FOUNDER],
      clock,
      keys: broken,
    })
    expect((await p.authenticate(reqWith(await token()))).ok).toBe(false)
  })

  it('refuses to be constructed with an invalid team domain or audience', () => {
    const base = { allowedEmails: [FOUNDER], clock, keys }
    expect(() => createAccessProvider({ ...base, teamDomain: 'evil.example.com', audience: AUD })).toThrow()
    expect(() => createAccessProvider({ ...base, teamDomain: TEAM, audience: 'short' })).toThrow()
  })
})

describe('M9-A production configuration is fail-closed', () => {
  const good: RawEnv = {
    SESSION_SECRET: 's'.repeat(40),
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    FOUNDER_EMAILS: FOUNDER,
  }

  it('accepts a complete production config', () => {
    expect(loadConfig(good)).toMatchObject({ ok: true, mode: 'production' })
  })

  it.each([
    ['SESSION_SECRET', undefined],
    ['SESSION_SECRET', 'short'],
    ['ACCESS_TEAM_DOMAIN', undefined],
    ['ACCESS_TEAM_DOMAIN', 'evil.example.com'],
    ['ACCESS_AUD', undefined],
    ['ACCESS_AUD', 'tiny'],
    ['FOUNDER_EMAILS', undefined],
    ['FOUNDER_EMAILS', ''],
    ['FOUNDER_EMAILS', '*@example.test'],
    ['FOUNDER_EMAILS', 'not-an-email'],
  ])('rejects %s = %s', (k, v) => {
    const env = { ...good, [k]: v } as RawEnv
    expect(loadConfig(env).ok).toBe(false)
  })

  it('treats an unset, misspelled or wrongly cased ORVETHEN_ENV as production', () => {
    for (const v of [undefined, '', 'Local', 'LOCAL', 'localhost', 'dev', 'local ', '1', 'true'])
      expect(loadConfig({ ORVETHEN_ENV: v, DEV_AUTH: '1' }).ok).toBe(false)
  })

  it('refuses production when ANY DEV_AUTH value is present, even malformed', () => {
    for (const v of ['1', 'true', '0', 'yes', ' 1', '1;', 'on'])
      expect(loadConfig({ ...good, DEV_AUTH: v }).ok).toBe(false)
  })

  it('only the exact "local" value yields development mode', () => {
    expect(
      loadConfig({ ORVETHEN_ENV: 'local', DEV_AUTH: '1', SESSION_SECRET: 'x'.repeat(40) }),
    ).toMatchObject({
      mode: 'local',
      devAuth: true,
    })
  })

  it('exposes no token or secret in the config problems list', () => {
    const r = loadConfig({ ...good, SESSION_SECRET: 'tooshort-SECRETVALUE' })
    expect(JSON.stringify(r)).not.toContain('SECRETVALUE')
  })

  it('the production Worker returns a generic 503 when configuration is incomplete', async () => {
    const res = await worker.fetch(new Request('https://orvethen.biz.id/api/v1/me'), {
      DB: createTestDb() as never,
      DEV_AUTH: '1',
    })
    expect(res.status).toBe(503)
    const text = await res.text()
    expect(text).not.toMatch(/SESSION_SECRET|ACCESS_|DEV_AUTH|FOUNDER/)
  })

  it('the production Worker never enables dev routes even with DEV_AUTH=1 on loopback', async () => {
    const env = { ...good, DB: createTestDb() as never, DEV_AUTH: '1' }
    const res = await worker.fetch(new Request('http://localhost/api/v1/dev/personas'), env)
    expect(res.status).toBe(503)
  })
})

describe('M9-A production app: identity gate, binding and DB-authoritative roles', () => {
  let db: Db
  let app: ReturnType<typeof createApp>
  const call = async (path: string, t?: string, init: RequestInit = {}) =>
    app.request(`https://orvethen.biz.id${path}`, {
      ...init,
      headers: { ...(init.headers ?? {}), ...(t ? { 'cf-access-jwt-assertion': t } : {}) },
    })

  beforeEach(() => {
    db = createTestDb()
    app = createApp({ db, clock, sessionSecret: 's'.repeat(40), identity: provider(), devAuth: true })
  })

  it('/health is public and reveals nothing', async () => {
    const r = await call('/health')
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ status: 'ok' })
  })

  it('rejects API and static requests without a valid Access JWT', async () => {
    expect((await call('/api/v1/me')).status).toBe(401)
    expect((await call('/api/v1/me', 'garbage')).status).toBe(401)
    expect((await call('/')).status).toBe(401)
    expect((await call('/api/v1/me', await token({ email: 'stranger@example.test' }))).status).toBe(403)
  })

  it('ignores the legacy session cookie and the dev login in production mode', async () => {
    expect((await call('/api/v1/dev/personas')).status).toBe(401)
    expect((await call('/api/v1/dev/personas', await token())).status).toBe(404)
    const login = await call('/api/v1/dev/login', await token(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-orvethen-csrf': '1' },
      body: JSON.stringify({ principalId: 'prn_x' }),
    })
    expect(login.status).toBe(404)
  })

  it('bootstraps exactly one founder on an empty installation and binds the subject', async () => {
    const t = await token()
    const r = await call('/api/v1/me', t)
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ role: 'founder', demo: false, organization: 'ORVETHEN' })
    // second request resolves the SAME principal, creates nothing new
    expect((await call('/api/v1/me', t)).status).toBe(200)
    const n = await db.prepare('SELECT COUNT(*) AS n FROM principals').first<{ n: number }>()
    const o = await db.prepare('SELECT COUNT(*) AS n FROM organizations').first<{ n: number }>()
    expect([n?.n, o?.n]).toEqual([1, 1])
    const a = await db
      .prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'identity.bootstrap_founder'")
      .first<{ n: number }>()
    expect(a?.n).toBe(1)
  })

  it('does not bootstrap when the installation already has an organization (no self-registration)', async () => {
    await seedDemoWorkspace(db, clock)
    const r = await call('/api/v1/me', await token())
    expect(r.status).toBe(403)
    const n = await db
      .prepare('SELECT COUNT(*) AS n FROM principals WHERE external_subject IS NOT NULL')
      .first<{ n: number }>()
    expect(n?.n).toBe(0)
  })

  it('role comes from the database, never from the token (demoted founder loses authority immediately)', async () => {
    const t = await token()
    expect((await call('/api/v1/controls', t)).status).toBe(200)
    await db.prepare("UPDATE memberships SET role = 'member'").run()
    expect((await call('/api/v1/controls', t)).status).toBe(403)
    await db.prepare("UPDATE memberships SET status = 'revoked'").run()
    expect((await call('/api/v1/me', t)).status).toBe(401)
  })

  it('a disabled principal is refused even with a valid token', async () => {
    const t = await token()
    await call('/api/v1/me', t)
    await db.prepare("UPDATE principals SET status = 'disabled'").run()
    expect((await call('/api/v1/me', t)).status).toBe(401)
  })

  it('refuses a second principal bound to the same external subject (unique index)', async () => {
    await call('/api/v1/me', await token())
    const p = await db
      .prepare('SELECT id, organization_id FROM principals')
      .first<{ id: string; organization_id: string }>()
    await expect(
      db
        .prepare(
          "INSERT INTO principals (id, organization_id, type, display_name, external_subject, created_at) VALUES ('prn_dup', ?, 'human', 'Dup', 'sub-founder-1', 'x')",
        )
        .bind(p?.organization_id)
        .run(),
    ).rejects.toThrow()
  })

  it('concurrent first logins create exactly one organization', async () => {
    const t = await token()
    const rs = await Promise.all([call('/api/v1/me', t), call('/api/v1/me', t), call('/api/v1/me', t)])
    expect(rs.every((r) => r.status === 200 || r.status === 403 || r.status === 500)).toBe(true)
    const o = await db.prepare('SELECT COUNT(*) AS n FROM organizations').first<{ n: number }>()
    expect(o?.n).toBe(1)
  })
})
