import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/api/app'
import { signSession } from '../src/api/session'
import {
  parseCheckpoint,
  publishCheckpoint,
  signCheckpoint,
  verifyAgainstAnchor,
} from '../src/audit-anchor/checkpoint'
import { createGithubAnchor } from '../src/audit-anchor/github'
import { createIntegrityGuard } from '../src/audit-anchor/guard'
import { createMockAnchor } from '../src/audit-anchor/mock'
import { loadConfig } from '../src/config'
import { auditHead, appendAudit } from '../src/domain/audit'
import { seedDemoWorkspace, type DemoWorkspace } from '../src/domain/demo-seed'
import { resolveCtx } from '../src/lib/context'
import type { Db } from '../src/lib/db'
import { createTestDb } from './helpers'

const KEY = 'anchor-signing-key-0123456789abcdef0123'
const SECRET = 'test-secret-0123456789abcdef0123456789abcdef'
let db: Db
let t = Date.parse('2026-11-28T10:00:00.000Z')
const clock = () => new Date(t)
let w: DemoWorkspace
let n = 0
const id = () => `anc_${++n}`

beforeEach(async () => {
  t = Date.parse('2026-11-28T10:00:00.000Z')
  n = 0
  db = createTestDb()
  w = await seedDemoWorkspace(db, clock)
})

/** Simulates a DB administrator rewriting history by bypassing the append-only triggers. */
async function rewriteChainFromDisk(seq: number) {
  // The helper db is node:sqlite in-memory; drop the triggers exactly as an admin with raw access could.
  await db.prepare('DROP TRIGGER audit_no_update').run()
  await db
    .prepare('UPDATE audit_events SET hash = ? WHERE organization_id = ? AND seq = ?')
    .bind('f'.repeat(64), w.orgId, seq)
    .run()
}

describe('M9-C checkpoint format and signing', () => {
  it('contains only org, seq, head, timestamp and signature - no payload or actor data', async () => {
    const head = await auditHead(db, w.orgId)
    const cp = await signCheckpoint(KEY, {
      org: w.orgId,
      seq: head!.seq,
      head: head!.hash,
      at: clock().toISOString(),
    })
    expect(Object.keys(cp).sort()).toEqual(['at', 'head', 'org', 'seq', 'sig', 'v'])
  })

  it('refuses to sign with a missing or short key', async () => {
    await expect(signCheckpoint('', { org: 'o', seq: 1, head: 'a'.repeat(64), at: 'x' })).rejects.toThrow()
    await expect(
      signCheckpoint('short', { org: 'o', seq: 1, head: 'a'.repeat(64), at: 'x' }),
    ).rejects.toThrow()
  })

  it('parser rejects malformed or hostile checkpoints', () => {
    const ok = { v: 1, org: 'o', seq: 1, head: 'a'.repeat(64), at: 'x', sig: 'b'.repeat(64) }
    expect(parseCheckpoint(ok)).not.toBeNull()
    for (const bad of [
      null,
      'x',
      [],
      { ...ok, v: 2 },
      { ...ok, seq: 0 },
      { ...ok, seq: 1.5 },
      { ...ok, head: 'zz' },
      { ...ok, sig: 'short' },
      { ...ok, org: 5 },
    ])
      expect(parseCheckpoint(bad)).toBeNull()
  })
})

describe('M9-C verification against the external anchor', () => {
  it('no anchor yet => no_anchor', async () => {
    const a = createMockAnchor()
    expect((await verifyAgainstAnchor(db, a, KEY, w.orgId)).status).toBe('no_anchor')
  })

  it('publish then verify => ok; later honest appends keep verifying ok', async () => {
    const a = createMockAnchor()
    expect(await publishCheckpoint(db, a, KEY, w.orgId, clock, id)).toMatchObject({ published: true })
    expect((await verifyAgainstAnchor(db, a, KEY, w.orgId)).status).toBe('ok')
    const f = await resolveCtx(db, clock, w.founderId, 'req_x')
    await appendAudit(f, { action: 'test.append', targetType: 't', targetId: '1' })
    const v = await verifyAgainstAnchor(db, a, KEY, w.orgId)
    expect(v.status).toBe('ok')
    if (v.status === 'ok') expect(v.headSeq).toBeGreaterThan(v.anchorSeq)
  })

  it('publishing twice for an unchanged head is a no-op (no wasted anchor writes)', async () => {
    const a = createMockAnchor()
    await publishCheckpoint(db, a, KEY, w.orgId, clock, id)
    expect(await publishCheckpoint(db, a, KEY, w.orgId, clock, id)).toEqual({
      published: false,
      reason: 'already_anchored',
    })
    expect(a.publishCalls).toBe(1)
  })

  it('DETECTS a rewritten history behind the anchor', async () => {
    const a = createMockAnchor()
    await publishCheckpoint(db, a, KEY, w.orgId, clock, id)
    const head = await auditHead(db, w.orgId)
    await rewriteChainFromDisk(head!.seq)
    const v = await verifyAgainstAnchor(db, a, KEY, w.orgId)
    expect(v.status).toBe('tampered')
  })

  it('DETECTS truncation / rollback of the chain below the anchored sequence', async () => {
    const a = createMockAnchor()
    await publishCheckpoint(db, a, KEY, w.orgId, clock, id)
    const head = await auditHead(db, w.orgId)
    await db.prepare('DROP TRIGGER audit_no_delete').run()
    await db
      .prepare('DELETE FROM audit_events WHERE organization_id = ? AND seq >= ?')
      .bind(w.orgId, head!.seq - 1)
      .run()
    expect((await verifyAgainstAnchor(db, a, KEY, w.orgId)).status).toBe('tampered')
  })

  it('DETECTS a forged checkpoint (wrong signing key) and an org-mismatched checkpoint', async () => {
    const a = createMockAnchor()
    const head = await auditHead(db, w.orgId)
    const forged = await signCheckpoint('another-key-0123456789abcdef01234567', {
      org: w.orgId,
      seq: head!.seq,
      head: head!.hash,
      at: clock().toISOString(),
    })
    await a.publish(forged)
    const v = await verifyAgainstAnchor(db, a, KEY, w.orgId)
    expect(v).toMatchObject({ status: 'tampered' })
    const b = createMockAnchor()
    const other = await signCheckpoint(KEY, { org: 'org_other', seq: head!.seq, head: head!.hash, at: 'x' })
    b.store.set(w.orgId, [other])
    expect((await verifyAgainstAnchor(db, b, KEY, w.orgId)).status).toBe('tampered')
  })

  it('anchor outage => unavailable (never silently ok)', async () => {
    const a = createMockAnchor()
    await publishCheckpoint(db, a, KEY, w.orgId, clock, id)
    a.failing = true
    expect((await verifyAgainstAnchor(db, a, KEY, w.orgId)).status).toBe('unavailable')
  })

  it('refuses to anchor a chain whose own hashes are already broken', async () => {
    const a = createMockAnchor()
    await db.prepare('DROP TRIGGER audit_no_update').run()
    await db
      .prepare('UPDATE audit_events SET action = ? WHERE organization_id = ? AND seq = 1')
      .bind('tampered', w.orgId)
      .run()
    expect(await publishCheckpoint(db, a, KEY, w.orgId, clock, id)).toEqual({
      published: false,
      reason: 'chain_invalid',
    })
    expect(a.publishCalls).toBe(0)
  })

  it('the local anchor log is append-only', async () => {
    const a = createMockAnchor()
    await publishCheckpoint(db, a, KEY, w.orgId, clock, id)
    await expect(db.prepare('UPDATE audit_anchor_log SET seq = 9').run()).rejects.toThrow()
    await expect(db.prepare('DELETE FROM audit_anchor_log').run()).rejects.toThrow()
  })
})

describe('M9-C integrity guard (fail closed for consequential operations)', () => {
  const mk = (
    anchor: ReturnType<typeof createMockAnchor> | null,
    extra: Partial<Parameters<typeof createIntegrityGuard>[0]> = {},
  ) =>
    createIntegrityGuard({
      db,
      clock,
      mode: 'production',
      anchor: anchor ? { provider: anchor, signingKey: KEY } : null,
      ...extra,
    })

  it('production without anchor and without risk acceptance => locked', async () => {
    const g = mk(null)
    const s = await g.check(w.orgId)
    expect(s.status).toBe('unconfigured')
    expect(g.allowsConsequential(s)).toBe(false)
  })

  it('production without anchor but with recorded risk acceptance => allowed, reported honestly', async () => {
    const g = mk(null, { riskAccepted: true })
    const s = await g.check(w.orgId)
    expect(s.status).toBe('risk_accepted')
    expect(g.allowsConsequential(s)).toBe(true)
  })

  it('local mode without anchor is disabled (allowed)', async () => {
    const g = createIntegrityGuard({ db, clock, mode: 'local', anchor: null })
    expect(g.allowsConsequential(await g.check(w.orgId))).toBe(true)
  })

  it('tampered => locked, and the lock is sticky even if the anchor later looks fine', async () => {
    const a = createMockAnchor()
    const g = mk(a)
    await g.publishNow(w.orgId)
    const head = await auditHead(db, w.orgId)
    await rewriteChainFromDisk(head!.seq)
    const s = await g.check(w.orgId, true)
    expect(s.status).toBe('tampered')
    a.store.clear() // attacker also wipes the anchor
    const s2 = await g.check(w.orgId, true)
    expect(s2.status).toBe('tampered')
    expect(g.allowsConsequential(s2)).toBe(false)
  })

  it('anchor outage => locked (retryable), recovers when the anchor returns', async () => {
    const a = createMockAnchor()
    const g = mk(a, { unavailableTtlMs: 1_000 })
    await g.publishNow(w.orgId)
    a.failing = true
    t += 120_000
    const s = await g.check(w.orgId)
    expect(s.status).toBe('unavailable')
    expect(g.allowsConsequential(s)).toBe(false)
    a.failing = false
    t += 5_000
    expect((await g.check(w.orgId)).status).toBe('ok')
  })

  it('publishIfDue is throttled and never throws', async () => {
    const a = createMockAnchor()
    const g = mk(a, { minPublishIntervalMs: 60_000 })
    await g.publishIfDue(w.orgId)
    const f = await resolveCtx(db, clock, w.founderId, 'req_x')
    await appendAudit(f, { action: 'x', targetType: 't', targetId: '1' })
    await g.publishIfDue(w.orgId) // within the interval: skipped
    expect(a.publishCalls).toBe(1)
    t += 61_000
    await g.publishIfDue(w.orgId)
    expect(a.publishCalls).toBe(2)
    a.failing = true
    await appendAudit(f, { action: 'y', targetType: 't', targetId: '2' })
    t += 61_000
    await expect(g.publishIfDue(w.orgId)).resolves.toBeUndefined()
  })
})

describe('M9-C integrity guard wired into the API', () => {
  const hdr = async (pid: string) => ({
    cookie: `orv_session=${await signSession(SECRET, pid, clock())}`,
    'content-type': 'application/json',
    'x-orvethen-csrf': '1',
  })
  const pause = (app: ReturnType<typeof createApp>, h: Record<string, string>) =>
    app.request('http://localhost/api/v1/controls/pause', {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ scope: 'global', active: true, reason: 'x' }),
    })

  it('locks writes with 423 on tamper but still allows reads and verification', async () => {
    const a = createMockAnchor()
    const guard = createIntegrityGuard({
      db,
      clock,
      mode: 'production',
      anchor: { provider: a, signingKey: KEY },
    })
    const app = createApp({ db, clock, sessionSecret: SECRET, devAuth: true, integrity: guard })
    const h = await hdr(w.founderId)
    expect((await pause(app, h)).status).toBe(200) // chain fine; checkpoint published after write
    expect(a.publishCalls).toBeGreaterThanOrEqual(1)
    const head = await auditHead(db, w.orgId)
    await rewriteChainFromDisk(head!.seq)
    const r = await pause(app, h)
    expect(r.status).toBe(423)
    const j = (await r.json()) as { error: { code: string; details: { integrity: string } } }
    expect(j.error).toMatchObject({ code: 'integrity_lock', details: { integrity: 'tampered' } })
    expect((await app.request('http://localhost/api/v1/me', { headers: h })).status).toBe(200)
    const anchorStatus = await app.request('http://localhost/api/v1/audit/anchor', { headers: h })
    expect(((await anchorStatus.json()) as { status: string }).status).toBe('tampered')
  })

  it('production with no anchor and no risk acceptance refuses every write', async () => {
    const guard = createIntegrityGuard({ db, clock, mode: 'production', anchor: null })
    const app = createApp({ db, clock, sessionSecret: SECRET, devAuth: true, integrity: guard })
    expect((await pause(app, await hdr(w.founderId))).status).toBe(423)
  })

  it('anchor status is founder/auditor only; publish is founder only', async () => {
    const a = createMockAnchor()
    const guard = createIntegrityGuard({
      db,
      clock,
      mode: 'production',
      anchor: { provider: a, signingKey: KEY },
    })
    const app = createApp({ db, clock, sessionSecret: SECRET, devAuth: true, integrity: guard })
    expect(
      (await app.request('http://localhost/api/v1/audit/anchor', { headers: await hdr(w.memberId) })).status,
    ).toBe(403)
    expect(
      (await app.request('http://localhost/api/v1/audit/anchor', { headers: await hdr(w.auditorId) })).status,
    ).toBe(200)
    const pub = (pid: string) =>
      hdr(pid).then((h) =>
        app.request('http://localhost/api/v1/audit/anchor/publish', {
          method: 'POST',
          headers: h,
          body: '{}',
        }),
      )
    expect((await pub(w.auditorId)).status).toBe(403)
    expect((await pub(w.founderId)).status).toBe(200)
  })
})

describe('M9-C GitHub anchor provider (no network: injected fetch)', () => {
  const TOKEN = 'ghp_FAKE_TOKEN_VALUE_1234567890'
  function fakeGithub() {
    const files = new Map<string, string>()
    const calls: Array<{ url: string; method: string; auth: string | null }> = []
    const impl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const headers = new Headers(init?.headers)
      calls.push({ url, method, auth: headers.get('authorization') })
      const m = url.match(/\/contents\/(anchors\/[^?]+)/)
      const path = m?.[1] ?? ''
      if (method === 'PUT') {
        if (files.has(path)) return new Response('exists', { status: 422 })
        files.set(path, atob(JSON.parse(String(init?.body)).content))
        return new Response('{}', { status: 201 })
      }
      if (files.has(path)) return new Response(files.get(path), { status: 200 })
      const dir = [...files.keys()].filter((k) => k.startsWith(`${path}/`))
      if (dir.length === 0) return new Response('nf', { status: 404 })
      return new Response(JSON.stringify(dir.map((k) => ({ name: k.split('/').pop() }))), { status: 200 })
    }) as typeof fetch
    return { files, calls, impl }
  }

  it('publishes one file per checkpoint and reads back the newest', async () => {
    const g = fakeGithub()
    const p = createGithubAnchor({ repo: 'owner/anchors', token: TOKEN, fetchImpl: g.impl })
    expect(await p.latest(w.orgId)).toBeNull()
    await publishCheckpoint(db, p, KEY, w.orgId, clock, id)
    const f = await resolveCtx(db, clock, w.founderId, 'req_x')
    await appendAudit(f, { action: 'x', targetType: 't', targetId: '1' })
    await publishCheckpoint(db, p, KEY, w.orgId, clock, id)
    expect([...g.files.keys()].every((k) => /^anchors\/[\w-]+\/\d{12}\.json$/.test(k))).toBe(true)
    expect(g.files.size).toBe(2)
    expect((await verifyAgainstAnchor(db, p, KEY, w.orgId)).status).toBe('ok')
  })

  it('never overwrites an existing checkpoint (create-only) and sends the token only as a bearer header', async () => {
    const g = fakeGithub()
    const p = createGithubAnchor({ repo: 'owner/anchors', token: TOKEN, fetchImpl: g.impl })
    const head = await auditHead(db, w.orgId)
    const cp = await signCheckpoint(KEY, { org: w.orgId, seq: head!.seq, head: head!.hash, at: 'x' })
    await p.publish(cp)
    await expect(p.publish(cp)).rejects.toThrow()
    expect(g.calls.every((c) => c.auth === `Bearer ${TOKEN}`)).toBe(true)
    expect(g.calls.every((c) => !c.url.includes(TOKEN))).toBe(true)
  })

  it('treats a malformed newest checkpoint as tampering, not as "no anchor"', async () => {
    const g = fakeGithub()
    const p = createGithubAnchor({ repo: 'owner/anchors', token: TOKEN, fetchImpl: g.impl })
    g.files.set(`anchors/${w.orgId}/000000000009.json`, '{"not":"a checkpoint"}')
    const guard = createIntegrityGuard({
      db,
      clock,
      mode: 'production',
      anchor: { provider: p, signingKey: KEY },
    })
    const s = await guard.check(w.orgId, true)
    expect(s.status).toBe('tampered')
  })

  it('network/API failure => unavailable (fail closed for writes)', async () => {
    const failing = (async () => new Response('boom', { status: 500 })) as typeof fetch
    const p = createGithubAnchor({ repo: 'owner/anchors', token: TOKEN, fetchImpl: failing })
    expect((await verifyAgainstAnchor(db, p, KEY, w.orgId)).status).toBe('unavailable')
  })

  it('rejects invalid repo / token / org identifiers (path-injection safe)', async () => {
    expect(() => createGithubAnchor({ repo: 'not a repo', token: TOKEN })).toThrow()
    expect(() => createGithubAnchor({ repo: 'o/r', token: '' })).toThrow()
    const g = fakeGithub()
    const p = createGithubAnchor({ repo: 'o/r', token: TOKEN, fetchImpl: g.impl })
    await expect(p.latest('../../etc')).rejects.toThrow()
    expect(g.calls.length).toBe(0)
  })
})

describe('M9-C production configuration for the anchor', () => {
  const base = {
    SESSION_SECRET: 's'.repeat(40),
    ACCESS_TEAM_DOMAIN: 'orv.cloudflareaccess.com',
    ACCESS_AUD: 'a'.repeat(64),
    FOUNDER_EMAILS: 'founder@example.test',
  }
  it('no anchor config is valid but reported as null (guard then locks writes unless risk accepted)', () => {
    expect(loadConfig(base)).toMatchObject({ ok: true, anchor: null, anchorRiskAccepted: false })
  })
  it('a complete anchor config is accepted', () => {
    const r = loadConfig({
      ...base,
      ANCHOR_REPO: 'o/anchors',
      ANCHOR_TOKEN: 't',
      ANCHOR_SIGNING_KEY: 'k'.repeat(40),
    })
    expect(r).toMatchObject({ ok: true, anchor: { repo: 'o/anchors' } })
  })
  it('partial, short, reused or malformed anchor config is refused', () => {
    expect(loadConfig({ ...base, ANCHOR_REPO: 'o/anchors' }).ok).toBe(false)
    expect(
      loadConfig({ ...base, ANCHOR_REPO: 'o/anchors', ANCHOR_TOKEN: 't', ANCHOR_SIGNING_KEY: 'short' }).ok,
    ).toBe(false)
    expect(
      loadConfig({
        ...base,
        ANCHOR_REPO: 'o/anchors',
        ANCHOR_TOKEN: 't',
        ANCHOR_SIGNING_KEY: base.SESSION_SECRET,
      }).ok,
    ).toBe(false)
    expect(
      loadConfig({ ...base, ANCHOR_REPO: 'bad repo', ANCHOR_TOKEN: 't', ANCHOR_SIGNING_KEY: 'k'.repeat(40) })
        .ok,
    ).toBe(false)
  })
  it('risk acceptance requires the exact literal', () => {
    expect(loadConfig({ ...base, ANCHOR_RISK_ACCEPTED: 'true' })).toMatchObject({ anchorRiskAccepted: false })
    expect(loadConfig({ ...base, ANCHOR_RISK_ACCEPTED: 'I_ACCEPT_UNANCHORED_AUDIT_RISK' })).toMatchObject({
      anchorRiskAccepted: true,
    })
  })
})
