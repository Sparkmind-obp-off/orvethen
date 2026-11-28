import { readFileSync, readdirSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { verifyAuditChain } from '../src/domain/audit'
import { setKillSwitch } from '../src/domain/controls'
import { seedDemo, type DemoSeed } from '../src/domain/fixtures'
import {
  LIVE_PROVIDERS_ALLOWED,
  advanceProvider,
  evaluateProvider,
  getProvider,
  listRegistry,
  registerAdapter,
  registerCapability,
  registerProvider,
  resolveAdapter,
  setAdapterEnabled,
  setCapabilityEnabled,
  setCapabilityKilled,
  setProviderKilled,
} from '../src/domain/registry'
import { grantVenturePermissions } from '../src/domain/ventures'
import { resolveCtx, type Ctx } from '../src/lib/context'
import type { Db } from '../src/lib/db'
import {
  defaultCapabilityDeps,
  invokeCapability,
  mockSearchAdapter,
  researchSearch,
  runAdapterContract,
  type CapabilityAdapter,
} from '../src/runtime/capabilities'
import { createTestDb } from './helpers'

let db: Db
let now = new Date('2026-11-28T10:00:00.000Z')
const clock = () => now
let s: DemoSeed
let f: Ctx
const ctxFor = (pid: string) => resolveCtx(db, clock, pid, 'req_test')

const evalFree = {
  costClass: 'free',
  freeTierVerified: true,
  commercialUseVerified: true,
  termsRef: 'doc://terms/synthetic-v1',
  region: 'global',
  quotaUnits: 3,
  note: 'synthetic fixture',
}

/** Fully enable a mock provider + capability + adapter. */
async function enableAll(over: { quota?: number; unitCost?: number; scopes?: string[] } = {}) {
  await registerCapability(f, {
    code: 'research.search',
    name: 'Research search',
    riskClass: 'low',
    accessMode: 'read',
    dataClasses: ['internal', 'confidential'],
  })
  await registerProvider(f, { code: 'mock-search', name: 'Mock search', kind: 'mock' })
  await evaluateProvider(f, 'mock-search', { ...evalFree, quotaUnits: over.quota ?? 3 })
  const adapter = await registerAdapter(f, {
    providerCode: 'mock-search',
    capabilityCode: 'research.search',
    scopes: over.scopes ?? ['research:read'],
    dataClasses: ['internal', 'confidential'],
    unitCost: over.unitCost ?? 1,
  })
  for (const to of ['approved', 'connected', 'enabled'] as const) await advanceProvider(f, 'mock-search', to)
  await setAdapterEnabled(f, adapter.id, true)
  await setCapabilityEnabled(f, 'research.search', true)
  return adapter
}
const call = (c: Ctx, q = 'synthetic', scope = 'research:read', ventureId = s.ventureA) =>
  invokeCapability(c, defaultCapabilityDeps, {
    ventureId,
    capabilityCode: 'research.search',
    scope,
    input: { query: q },
  })

beforeEach(async () => {
  now = new Date('2026-11-28T10:00:00.000Z')
  db = createTestDb()
  s = await seedDemo(db, clock)
  f = await ctxFor(s.founderId)
})

describe('M7 disabled by default', () => {
  it('new providers are discovered, unknown-cost, unverified, zero quota, and unusable', async () => {
    const p = await registerProvider(f, { code: 'prov-a', name: 'Prov A', kind: 'mock' })
    expect(p).toMatchObject({
      status: 'discovered',
      cost_class: 'unknown',
      free_tier_verified: 0,
      commercial_use_verified: 0,
      quota_units: 0,
      killed: 0,
    })
  })
  it('new capabilities are disabled with unknown risk and cannot be enabled until assessed', async () => {
    const c = await registerCapability(f, { code: 'x.read', name: 'X', accessMode: 'read' })
    expect(c).toMatchObject({ enabled: 0, killed: 0, risk_class: 'unknown' })
    await expect(setCapabilityEnabled(f, 'x.read', true)).rejects.toMatchObject({ code: 'policy_denied' })
  })
  it('new adapters are disabled', async () => {
    await registerCapability(f, { code: 'x.read', name: 'X', riskClass: 'low', accessMode: 'read' })
    await registerProvider(f, { code: 'prov-a', name: 'Prov A', kind: 'mock' })
    const a = await registerAdapter(f, { providerCode: 'prov-a', capabilityCode: 'x.read' })
    expect(a.status).toBe('disabled')
  })
  it('a registered-but-unenabled capability resolves to nothing (deny, audited)', async () => {
    await registerCapability(f, { code: 'research.search', name: 'R', riskClass: 'low', accessMode: 'read' })
    await expect(call(f)).rejects.toMatchObject({
      code: 'policy_denied',
      details: { code: 'capability_disabled' },
    })
    const row = await db
      .prepare("SELECT decision, evidence_ref FROM audit_events WHERE action = 'capability.resolve'")
      .first<{ decision: string; evidence_ref: string }>()
    expect(row).toMatchObject({ decision: 'deny', evidence_ref: 'capability_disabled' })
  })
  it('only the founder administers the registry; members cannot even list it', async () => {
    const e = await ctxFor(s.execId)
    await expect(registerProvider(e, { code: 'p-x', name: 'x', kind: 'mock' })).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(registerCapability(e, { code: 'c.x', name: 'x', accessMode: 'read' })).rejects.toMatchObject(
      { code: 'forbidden' },
    )
    await expect(listRegistry(await ctxFor(s.memberId))).rejects.toMatchObject({ code: 'forbidden' })
    expect((await listRegistry(e)).providers).toEqual([])
  })
})

describe('M7 cost and Rp0 controls', () => {
  it('refuses to approve a paid or unknown-cost provider', async () => {
    for (const costClass of ['paid', 'unknown'] as const) {
      await registerProvider(f, { code: `prov-${costClass}`, name: costClass, kind: 'mock' })
      await evaluateProvider(f, `prov-${costClass}`, { ...evalFree, costClass })
      await expect(advanceProvider(f, `prov-${costClass}`, 'approved')).rejects.toMatchObject({
        details: { code: 'cost_not_free' },
      })
    }
  })
  it('free tier and commercial-use rights must be verified, never assumed', async () => {
    await registerProvider(f, { code: 'prov-a', name: 'A', kind: 'mock' })
    await evaluateProvider(f, 'prov-a', { ...evalFree, freeTierVerified: false })
    await expect(advanceProvider(f, 'prov-a', 'approved')).rejects.toMatchObject({
      details: { code: 'unverified_terms' },
    })
    await registerProvider(f, { code: 'prov-b', name: 'B', kind: 'mock' })
    await evaluateProvider(f, 'prov-b', { ...evalFree, commercialUseVerified: false })
    await expect(advanceProvider(f, 'prov-b', 'approved')).rejects.toMatchObject({
      details: { code: 'unverified_terms' },
    })
  })
  it('enforces the lifecycle order: cannot skip evaluation or approval', async () => {
    await registerProvider(f, { code: 'prov-a', name: 'A', kind: 'mock' })
    await expect(advanceProvider(f, 'prov-a', 'enabled')).rejects.toMatchObject({
      code: 'invalid_transition',
    })
    await expect(advanceProvider(f, 'prov-a', 'approved')).rejects.toMatchObject({
      code: 'invalid_transition',
    })
    await evaluateProvider(f, 'prov-a', evalFree)
    await expect(advanceProvider(f, 'prov-a', 'connected')).rejects.toMatchObject({
      code: 'invalid_transition',
    })
    await advanceProvider(f, 'prov-a', 'rejected')
    await expect(advanceProvider(f, 'prov-a', 'approved')).rejects.toMatchObject({
      code: 'invalid_transition',
    }) // rejected is terminal
  })
  it('a provider cannot be enabled without an adapter', async () => {
    await registerProvider(f, { code: 'prov-a', name: 'A', kind: 'mock' })
    await evaluateProvider(f, 'prov-a', evalFree)
    for (const to of ['approved', 'connected'] as const) await advanceProvider(f, 'prov-a', to)
    await expect(advanceProvider(f, 'prov-a', 'enabled')).rejects.toMatchObject({
      details: { code: 'no_adapter' },
    })
  })
  it('enforces provider quota atomically and never overspends', async () => {
    await enableAll({ quota: 3, unitCost: 1 })
    await call(f)
    await call(f)
    await call(f)
    await expect(call(f)).rejects.toMatchObject({ details: { code: 'quota_exhausted' } })
    expect((await getProvider(f, 'mock-search'))!.used_units).toBe(3)
    const calls = await Promise.allSettled([call(f), call(f)])
    expect(calls.every((c) => c.status === 'rejected')).toBe(true)
    expect((await getProvider(f, 'mock-search'))!.used_units).toBe(3)
  })
  it('records usage per venture', async () => {
    await enableAll()
    await call(f)
    const u = await db
      .prepare('SELECT venture_id, units FROM provider_usage')
      .first<{ venture_id: string; units: number }>()
    expect(u).toMatchObject({ venture_id: s.ventureA, units: 1 })
  })
})

describe('M7 live providers are impossible in this build', () => {
  it('the live switch is a compile-time constant set to false', () => {
    expect(LIVE_PROVIDERS_ALLOWED).toBe(false)
  })
  it('a live provider can be recorded but never connected or enabled, and its adapter never enabled', async () => {
    await registerCapability(f, { code: 'research.search', name: 'R', riskClass: 'low', accessMode: 'read' })
    await registerProvider(f, { code: 'live-prov', name: 'Live', kind: 'live' })
    await evaluateProvider(f, 'live-prov', evalFree)
    const a = await registerAdapter(f, {
      providerCode: 'live-prov',
      capabilityCode: 'research.search',
      configRef: 'secret:LIVE_PROV_API_KEY',
      scopes: ['research:read'],
    })
    await advanceProvider(f, 'live-prov', 'approved')
    await expect(advanceProvider(f, 'live-prov', 'connected')).rejects.toMatchObject({
      details: { code: 'live_provider_disabled' },
    })
    await expect(setAdapterEnabled(f, a.id, true)).rejects.toMatchObject({
      details: { code: 'live_provider_disabled' },
    })
  })
  it('even if rows are forced to enabled in the DB, resolution still refuses a live provider', async () => {
    await enableAll()
    await db.prepare("UPDATE providers SET kind = 'live' WHERE code = 'mock-search'").run()
    await expect(call(f)).rejects.toMatchObject({ details: { code: 'live_provider_disabled' } })
  })
  it('even a mock-enabled row cannot invoke a live adapter implementation', async () => {
    await enableAll()
    const liveImpl: CapabilityAdapter = {
      key: 'mock-search/research.search',
      kind: 'live',
      invoke: async () => {
        throw new Error('network!')
      },
    }
    await expect(
      invokeCapability(
        f,
        { ...defaultCapabilityDeps, adapters: { [liveImpl.key]: liveImpl } },
        {
          ventureId: s.ventureA,
          capabilityCode: 'research.search',
          scope: 'research:read',
          input: { query: 'q' },
        },
      ),
    ).rejects.toMatchObject({ code: 'policy_denied' })
  })
  it('no runtime/registry source performs network I/O or contains credentials', () => {
    const files = [
      '../src/domain/registry.ts',
      '../src/runtime/capabilities.ts',
      ...readdirSync(new URL('../src/runtime/', import.meta.url)).map((x) => `../src/runtime/${x}`),
    ]
    for (const rel of files) {
      const src = readFileSync(new URL(rel, import.meta.url), 'utf8')
      expect(src, rel).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket\(|node:http|node:net/)
      expect(src, rel).not.toMatch(/\bsk-(live|test)-[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}/)
    }
  })
})

describe('M7 policy controls on resolution', () => {
  it('requires the scope, data classification, and venture authorization', async () => {
    await enableAll()
    await expect(call(f, 'q', 'other:scope')).rejects.toMatchObject({
      details: { code: 'scope_not_granted' },
    })
    await db
      .prepare("UPDATE ventures SET data_classification = 'restricted' WHERE id = ?")
      .bind(s.ventureB)
      .run()
    await expect(call(f, 'q', 'research:read', s.ventureB)).rejects.toMatchObject({
      details: { code: 'capability_data_class' },
    })
    const e = await ctxFor(s.execId) // no grant
    await expect(call(e)).rejects.toMatchObject({ code: 'forbidden' })
    const other = await ctxFor(s.otherFounderId)
    await expect(call(other)).rejects.toMatchObject({ code: 'not_found' })
    await grantVenturePermissions(f, {
      principalId: s.execId,
      ventureId: s.ventureA,
      permissions: ['venture:read', 'task:execute'],
    })
    await expect(call(await ctxFor(s.execId))).resolves.toBeTruthy()
  })
  it('adapter-level data classes are enforced independently of the capability', async () => {
    await enableAll()
    await db.prepare('UPDATE provider_adapters SET data_classes = \'["internal"]\'').run() // venture is confidential
    await expect(call(f)).rejects.toMatchObject({ details: { code: 'adapter_data_class' } })
  })
  it('capability, provider, global and venture kill switches each stop calls', async () => {
    await enableAll({ quota: 50 })
    await expect(call(f)).resolves.toBeTruthy()
    await setCapabilityKilled(f, 'research.search', true)
    await expect(call(f)).rejects.toMatchObject({ details: { code: 'capability_killed' } })
    await setCapabilityKilled(f, 'research.search', false)
    await setProviderKilled(f, 'mock-search', true)
    await expect(call(f)).rejects.toMatchObject({ details: { code: 'provider_killed' } })
    await setProviderKilled(f, 'mock-search', false)
    await setKillSwitch(f, 'venture', s.ventureA, true, 'drill')
    await expect(call(f)).rejects.toMatchObject({ code: 'kill_switch_active' })
    await setKillSwitch(f, 'venture', s.ventureA, false, 'clear')
    await setKillSwitch(f, 'global', null, true, 'drill')
    await expect(call(f)).rejects.toMatchObject({ code: 'kill_switch_active' })
    await setKillSwitch(f, 'global', null, false, 'clear')
    await expect(call(f)).resolves.toBeTruthy()
  })
  it('suspending or disconnecting a provider disables its adapters', async () => {
    const a = await enableAll()
    await advanceProvider(f, 'mock-search', 'suspended')
    expect(
      (await db
        .prepare('SELECT status FROM provider_adapters WHERE id = ?')
        .bind(a.id)
        .first<{ status: string }>())!.status,
    ).toBe('disabled')
    await expect(call(f)).rejects.toMatchObject({ code: 'policy_denied' })
  })
  it('prefers the cheapest eligible adapter and falls back when it is exhausted', async () => {
    await enableAll({ quota: 1, unitCost: 1 })
    await registerProvider(f, { code: 'mock-search-2', name: 'Mock 2', kind: 'mock' })
    await evaluateProvider(f, 'mock-search-2', { ...evalFree, quotaUnits: 5 })
    const a2 = await registerAdapter(f, {
      providerCode: 'mock-search-2',
      capabilityCode: 'research.search',
      scopes: ['research:read'],
      dataClasses: ['internal', 'confidential'],
      unitCost: 2,
    })
    for (const to of ['approved', 'connected', 'enabled'] as const)
      await advanceProvider(f, 'mock-search-2', to)
    await setAdapterEnabled(f, a2.id, true)
    const first = await resolveAdapter(f, {
      ventureId: s.ventureA,
      capabilityCode: 'research.search',
      scope: 'research:read',
    })
    expect(first.providerCode).toBe('mock-search')
    const second = await resolveAdapter(f, {
      ventureId: s.ventureA,
      capabilityCode: 'research.search',
      scope: 'research:read',
    })
    expect(second.providerCode).toBe('mock-search-2')
  })
})

describe('M7 secrets', () => {
  it('only a secret BINDING NAME may be stored; literal secrets and URLs are refused', async () => {
    await registerCapability(f, { code: 'research.search', name: 'R', riskClass: 'low', accessMode: 'read' })
    await registerProvider(f, { code: 'prov-a', name: 'A', kind: 'mock' })
    for (const bad of [
      'sk-live-abcdefghijklmnop',
      'https://user:pass@host',
      'my-api-key',
      'secret:lowercase',
      'Bearer abcdefghij1234',
    ]) {
      await expect(
        registerAdapter(f, { providerCode: 'prov-a', capabilityCode: 'research.search', configRef: bad }),
      ).rejects.toMatchObject({ code: 'validation_failed' })
    }
    await expect(
      registerAdapter(f, {
        providerCode: 'prov-a',
        capabilityCode: 'research.search',
        configRef: 'secret:PROV_A_API_KEY',
      }),
    ).resolves.toBeTruthy()
  })
  it('the registry listing never exposes config_ref values', async () => {
    await registerCapability(f, { code: 'research.search', name: 'R', riskClass: 'low', accessMode: 'read' })
    await registerProvider(f, { code: 'prov-a', name: 'A', kind: 'mock' })
    await registerAdapter(f, {
      providerCode: 'prov-a',
      capabilityCode: 'research.search',
      configRef: 'secret:PROV_A_API_KEY',
    })
    const json = JSON.stringify(await listRegistry(f))
    expect(json).not.toContain('PROV_A_API_KEY')
    expect(json).toContain('has_config_ref')
  })
})

describe('M7 mock adapter contract tests', () => {
  it('mock search adapter satisfies the contract: valid output, provenance, deterministic, mock kind', async () => {
    const r = await runAdapterContract(
      mockSearchAdapter,
      defaultCapabilityDeps.contracts['research.search']!,
      { query: 'synthetic' },
    )
    expect(r).toEqual({ validOutput: true, deterministic: true, kind: 'mock' })
  })
  it('output is rejected without provenance or with extra fields', () => {
    const bad = { results: [], provenance: { source: 's', retrievedAt: '2026-11-28T10:00:00.000Z' } }
    expect(researchSearch.output.safeParse(bad).success).toBe(false)
    expect(
      researchSearch.output.safeParse({
        results: [],
        provenance: { source: 's', retrievedAt: '2026-11-28T10:00:00.000Z', adapterId: 'a' },
        extra: 1,
      }).success,
    ).toBe(false)
  })
  it('input validation rejects empty, oversized and smuggled fields before any adapter runs', async () => {
    await enableAll()
    for (const input of [{ query: '' }, { query: 'x'.repeat(500) }, { query: 'ok', ventureId: s.ventureB }]) {
      await expect(
        invokeCapability(f, defaultCapabilityDeps, {
          ventureId: s.ventureA,
          capabilityCode: 'research.search',
          scope: 'research:read',
          input,
        }),
      ).rejects.toMatchObject({ code: 'validation_failed' })
    }
    expect((await getProvider(f, 'mock-search'))!.used_units).toBe(0) // rejected before quota is touched
  })
  it('a non-conforming adapter output is rejected and never returned', async () => {
    await enableAll()
    const broken: CapabilityAdapter = {
      key: 'mock-search/research.search',
      kind: 'mock',
      invoke: async () => ({ results: 'nope' }),
    }
    await expect(
      invokeCapability(
        f,
        { ...defaultCapabilityDeps, adapters: { [broken.key]: broken } },
        {
          ventureId: s.ventureA,
          capabilityCode: 'research.search',
          scope: 'research:read',
          input: { query: 'q' },
        },
      ),
    ).rejects.toMatchObject({ code: 'internal' })
  })
  it('end-to-end returns synthetic data with provenance and keeps the audit chain valid', async () => {
    const a = await enableAll()
    const out = (await call(f, 'market size')) as {
      results: Array<{ snippet: string }>
      provenance: { adapterId: string; source: string }
    }
    expect(out.provenance).toMatchObject({ source: 'mock-search', adapterId: a.id })
    expect(out.results[0]!.snippet).toContain('Synthetic')
    expect((await verifyAuditChain(f)).ok).toBe(true)
  })
})
