import { z } from 'zod'
import type { Ctx } from '../lib/context'
import { nowIso, requireFounder } from '../lib/context'
import { AppError } from '../lib/errors'
import { newId } from '../lib/ids'
import { authorizeVenture } from './access'
import { appendAudit } from './audit'
import { haltState } from './controls'

/** This build can never connect a live provider. Flipping this is a founder-approved code change, not a runtime setting. */
export const LIVE_PROVIDERS_ALLOWED = false as const

export type ProviderStatus =
  | 'discovered'
  | 'evaluated'
  | 'approved'
  | 'connected'
  | 'enabled'
  | 'monitored'
  | 'rejected'
  | 'suspended'
  | 'expired'
  | 'disconnected'

const FORWARD: Record<string, ProviderStatus[]> = {
  discovered: ['evaluated', 'rejected'],
  evaluated: ['approved', 'rejected'],
  approved: ['connected', 'rejected', 'suspended'],
  connected: ['enabled', 'disconnected', 'suspended'],
  enabled: ['monitored', 'disconnected', 'suspended', 'expired'],
  monitored: ['disconnected', 'suspended', 'expired'],
  suspended: ['evaluated', 'disconnected'],
  expired: ['evaluated', 'disconnected'],
  disconnected: ['evaluated'],
  rejected: [],
}

export interface CapabilityRow {
  id: string
  organization_id: string
  code: string
  name: string
  description: string
  contract_version: number
  risk_class: 'low' | 'medium' | 'high' | 'unknown'
  access_mode: 'read' | 'write'
  data_classes: string
  enabled: number
  killed: number
}
export interface ProviderRow {
  id: string
  organization_id: string
  code: string
  name: string
  kind: 'mock' | 'live'
  status: ProviderStatus
  cost_class: 'free' | 'paid' | 'unknown'
  free_tier_verified: number
  commercial_use_verified: number
  terms_ref: string | null
  region: string | null
  quota_units: number
  used_units: number
  killed: number
  evaluation_note: string
}
export interface AdapterRow {
  id: string
  organization_id: string
  provider_id: string
  capability_id: string
  status: 'disabled' | 'enabled'
  scopes: string
  data_classes: string
  config_ref: string | null
  unit_cost: number
}

const code = z.string().regex(/^[a-z][a-z0-9_.-]{1,63}$/)
const classes = z.array(z.enum(['internal', 'confidential', 'restricted'])).min(1)
const json = <T>(s: string, fb: T): T => {
  try {
    return JSON.parse(s) as T
  } catch {
    return fb
  }
}

const need = (c: Ctx) => {
  if (c.orgRole === 'member')
    throw new AppError('forbidden', 'Registry requires founder, executive or auditor')
}

/* ------------------------------ Capabilities ------------------------------ */

export const CapabilityInput = z.object({
  code,
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).default(''),
  riskClass: z.enum(['low', 'medium', 'high', 'unknown']).default('unknown'),
  accessMode: z.enum(['read', 'write']),
  dataClasses: classes.default(['internal']),
})

export async function registerCapability(ctx: Ctx, raw: unknown): Promise<CapabilityRow> {
  requireFounder(ctx)
  const p = CapabilityInput.safeParse(raw)
  if (!p.success)
    throw new AppError('validation_failed', 'Invalid capability', { details: p.error.flatten() })
  const c = p.data
  const id = newId('cap', ctx.clock())
  try {
    await ctx.db
      .prepare(
        'INSERT INTO capabilities (id, organization_id, code, name, description, risk_class, access_mode, data_classes, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      )
      .bind(
        id,
        ctx.orgId,
        c.code,
        c.name,
        c.description,
        c.riskClass,
        c.accessMode,
        JSON.stringify(c.dataClasses),
        nowIso(ctx),
      )
      .run()
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) throw new AppError('conflict', 'Capability code exists')
    throw e
  }
  await appendAudit(ctx, {
    action: 'capability.register',
    targetType: 'capability',
    targetId: id,
    decision: 'allow',
    payload: c,
  })
  return (await ctx.db.prepare('SELECT * FROM capabilities WHERE id = ?').bind(id).first<CapabilityRow>())!
}

export async function setCapabilityEnabled(ctx: Ctx, capCode: string, enabled: boolean): Promise<void> {
  requireFounder(ctx)
  const cap = await ctx.db
    .prepare('SELECT * FROM capabilities WHERE organization_id = ? AND code = ?')
    .bind(ctx.orgId, capCode)
    .first<CapabilityRow>()
  if (!cap) throw new AppError('not_found', 'Capability not found')
  // Unassessed risk cannot be enabled: unknown is high until assessed.
  if (enabled && cap.risk_class === 'unknown')
    throw new AppError('policy_denied', 'Capability risk must be assessed before enabling')
  await ctx.db
    .prepare('UPDATE capabilities SET enabled = ? WHERE id = ?')
    .bind(enabled ? 1 : 0, cap.id)
    .run()
  await appendAudit(ctx, {
    action: enabled ? 'capability.enable' : 'capability.disable',
    targetType: 'capability',
    targetId: cap.id,
    decision: 'allow',
  })
}

export async function setCapabilityKilled(ctx: Ctx, capCode: string, killed: boolean): Promise<void> {
  requireFounder(ctx)
  const r = await ctx.db
    .prepare('UPDATE capabilities SET killed = ? WHERE organization_id = ? AND code = ?')
    .bind(killed ? 1 : 0, ctx.orgId, capCode)
    .run()
  if (r.meta.changes !== 1) throw new AppError('not_found', 'Capability not found')
  await appendAudit(ctx, {
    action: killed ? 'capability.kill' : 'capability.unkill',
    targetType: 'capability',
    targetId: capCode,
    decision: 'allow',
  })
}

/* ------------------------------ Providers ------------------------------ */

export const ProviderInput = z.object({
  code,
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['mock', 'live']),
})

/** New providers are always DISCOVERED / unknown cost / unverified / not killed / zero quota. */
export async function registerProvider(ctx: Ctx, raw: unknown): Promise<ProviderRow> {
  requireFounder(ctx)
  const p = ProviderInput.safeParse(raw)
  if (!p.success) throw new AppError('validation_failed', 'Invalid provider', { details: p.error.flatten() })
  const id = newId('prv', ctx.clock())
  const ts = nowIso(ctx)
  try {
    await ctx.db
      .prepare(
        'INSERT INTO providers (id, organization_id, code, name, kind, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
      )
      .bind(id, ctx.orgId, p.data.code, p.data.name, p.data.kind, ts, ts)
      .run()
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) throw new AppError('conflict', 'Provider code exists')
    throw e
  }
  await appendAudit(ctx, {
    action: 'provider.register',
    targetType: 'provider',
    targetId: id,
    decision: 'allow',
    payload: p.data,
  })
  return (await getProvider(ctx, p.data.code))!
}

export async function getProvider(ctx: Ctx, provCode: string): Promise<ProviderRow | null> {
  return ctx.db
    .prepare('SELECT * FROM providers WHERE organization_id = ? AND code = ?')
    .bind(ctx.orgId, provCode)
    .first<ProviderRow>()
}

export const EvaluationInput = z.object({
  costClass: z.enum(['free', 'paid', 'unknown']),
  freeTierVerified: z.boolean(),
  commercialUseVerified: z.boolean(),
  termsRef: z.string().trim().min(3).max(300),
  region: z.string().trim().min(2).max(60),
  quotaUnits: z.number().int().min(0),
  note: z.string().max(500).default(''),
})

/** Records evaluation FACTS supplied by the founder. Nothing is inferred (no assumed free tier or commercial rights). */
export async function evaluateProvider(ctx: Ctx, provCode: string, raw: unknown): Promise<ProviderRow> {
  requireFounder(ctx)
  const p = EvaluationInput.safeParse(raw)
  if (!p.success)
    throw new AppError('validation_failed', 'Invalid evaluation', { details: p.error.flatten() })
  const prov = await getProvider(ctx, provCode)
  if (!prov) throw new AppError('not_found', 'Provider not found')
  if (!FORWARD[prov.status]?.includes('evaluated'))
    throw new AppError('invalid_transition', `Cannot evaluate a ${prov.status} provider`)
  const e = p.data
  await ctx.db
    .prepare(
      "UPDATE providers SET status = 'evaluated', cost_class = ?, free_tier_verified = ?, commercial_use_verified = ?, terms_ref = ?, region = ?, quota_units = ?, evaluation_note = ?, updated_at = ? WHERE id = ?",
    )
    .bind(
      e.costClass,
      e.freeTierVerified ? 1 : 0,
      e.commercialUseVerified ? 1 : 0,
      e.termsRef,
      e.region,
      e.quotaUnits,
      e.note,
      nowIso(ctx),
      prov.id,
    )
    .run()
  await appendAudit(ctx, {
    action: 'provider.evaluate',
    targetType: 'provider',
    targetId: prov.id,
    decision: 'allow',
    payload: e,
  })
  return (await getProvider(ctx, provCode))!
}

export async function advanceProvider(ctx: Ctx, provCode: string, to: ProviderStatus): Promise<ProviderRow> {
  requireFounder(ctx)
  const prov = await getProvider(ctx, provCode)
  if (!prov) throw new AppError('not_found', 'Provider not found')
  if (!FORWARD[prov.status]?.includes(to))
    throw new AppError('invalid_transition', `Cannot move provider from ${prov.status} to ${to}`)
  const deny = async (reason: string, msg: string): Promise<never> => {
    await appendAudit(ctx, {
      action: `provider.${to}`,
      targetType: 'provider',
      targetId: prov.id,
      decision: 'deny',
      evidenceRef: reason,
    })
    throw new AppError('policy_denied', msg, { details: { code: reason } })
  }
  if (to === 'approved') {
    if (prov.cost_class !== 'free')
      return deny('cost_not_free', 'Rp0 policy: only verified-free providers can be approved')
    if (!prov.free_tier_verified || !prov.commercial_use_verified)
      return deny('unverified_terms', 'Free tier and commercial-use rights must be verified, never assumed')
  }
  if (to === 'connected' || to === 'enabled' || to === 'monitored') {
    if (prov.kind === 'live' && !LIVE_PROVIDERS_ALLOWED)
      return deny('live_provider_disabled', 'Live providers cannot be connected in this build')
  }
  if (to === 'enabled') {
    const n = await ctx.db
      .prepare('SELECT COUNT(*) AS n FROM provider_adapters WHERE provider_id = ?')
      .bind(prov.id)
      .first<{ n: number }>()
    if (!n || n.n === 0) return deny('no_adapter', 'Provider needs at least one adapter before enabling')
  }
  await ctx.db
    .prepare('UPDATE providers SET status = ?, updated_at = ? WHERE id = ?')
    .bind(to, nowIso(ctx), prov.id)
    .run()
  if (['rejected', 'suspended', 'disconnected', 'expired'].includes(to)) {
    await ctx.db
      .prepare("UPDATE provider_adapters SET status = 'disabled' WHERE provider_id = ?")
      .bind(prov.id)
      .run()
  }
  await appendAudit(ctx, {
    action: `provider.${to}`,
    targetType: 'provider',
    targetId: prov.id,
    decision: 'allow',
  })
  return (await getProvider(ctx, provCode))!
}

export async function setProviderKilled(ctx: Ctx, provCode: string, killed: boolean): Promise<void> {
  requireFounder(ctx)
  const r = await ctx.db
    .prepare('UPDATE providers SET killed = ?, updated_at = ? WHERE organization_id = ? AND code = ?')
    .bind(killed ? 1 : 0, nowIso(ctx), ctx.orgId, provCode)
    .run()
  if (r.meta.changes !== 1) throw new AppError('not_found', 'Provider not found')
  await appendAudit(ctx, {
    action: killed ? 'provider.kill' : 'provider.unkill',
    targetType: 'provider',
    targetId: provCode,
    decision: 'allow',
  })
}

/* ------------------------------ Adapters ------------------------------ */

const SECRET_REF = /^secret:[A-Z][A-Z0-9_]{2,63}$/
export const AdapterInput = z.object({
  providerCode: code,
  capabilityCode: code,
  scopes: z.array(z.string().min(1).max(60)).max(20).default([]),
  dataClasses: classes.default(['internal']),
  configRef: z.string().optional(),
  unitCost: z.number().int().min(0).default(0),
})

export async function registerAdapter(ctx: Ctx, raw: unknown): Promise<AdapterRow> {
  requireFounder(ctx)
  const p = AdapterInput.safeParse(raw)
  if (!p.success) throw new AppError('validation_failed', 'Invalid adapter', { details: p.error.flatten() })
  const a = p.data
  // Only the NAME of a secret binding may be stored. Anything else (a literal key, URL with creds) is refused.
  if (a.configRef !== undefined && !SECRET_REF.test(a.configRef)) {
    throw new AppError(
      'validation_failed',
      'configRef must be a secret binding name like secret:PROVIDER_API_KEY; never a secret value',
    )
  }
  const prov = await getProvider(ctx, a.providerCode)
  const cap = await ctx.db
    .prepare('SELECT * FROM capabilities WHERE organization_id = ? AND code = ?')
    .bind(ctx.orgId, a.capabilityCode)
    .first<CapabilityRow>()
  if (!prov || !cap) throw new AppError('not_found', 'Provider or capability not found')
  const id = newId('adp', ctx.clock())
  try {
    await ctx.db
      .prepare(
        'INSERT INTO provider_adapters (id, organization_id, provider_id, capability_id, scopes, data_classes, config_ref, unit_cost, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      )
      .bind(
        id,
        ctx.orgId,
        prov.id,
        cap.id,
        JSON.stringify(a.scopes),
        JSON.stringify(a.dataClasses),
        a.configRef ?? null,
        a.unitCost,
        nowIso(ctx),
      )
      .run()
  } catch (e) {
    if (/UNIQUE/i.test(String(e)))
      throw new AppError('conflict', 'Adapter already registered for this provider/capability')
    throw e
  }
  await appendAudit(ctx, {
    action: 'adapter.register',
    targetType: 'provider_adapter',
    targetId: id,
    decision: 'allow',
    payload: { ...a, configRef: a.configRef ? '[binding-name]' : null },
  })
  return (await ctx.db.prepare('SELECT * FROM provider_adapters WHERE id = ?').bind(id).first<AdapterRow>())!
}

export async function setAdapterEnabled(ctx: Ctx, adapterId: string, enabled: boolean): Promise<void> {
  requireFounder(ctx)
  const row = await ctx.db
    .prepare(
      'SELECT a.*, p.status AS pstatus, p.kind AS pkind, p.cost_class AS pcost FROM provider_adapters a JOIN providers p ON p.id = a.provider_id WHERE a.id = ? AND a.organization_id = ?',
    )
    .bind(adapterId, ctx.orgId)
    .first<AdapterRow & { pstatus: ProviderStatus; pkind: string; pcost: string }>()
  if (!row) throw new AppError('not_found', 'Adapter not found')
  if (enabled) {
    const why =
      row.pkind === 'live' && !LIVE_PROVIDERS_ALLOWED
        ? 'live_provider_disabled'
        : row.pcost !== 'free'
          ? 'cost_not_free'
          : row.pstatus !== 'enabled' && row.pstatus !== 'monitored'
            ? 'provider_not_enabled'
            : null
    if (why) {
      await appendAudit(ctx, {
        action: 'adapter.enable',
        targetType: 'provider_adapter',
        targetId: adapterId,
        decision: 'deny',
        evidenceRef: why,
      })
      throw new AppError('policy_denied', `Adapter cannot be enabled: ${why}`, { details: { code: why } })
    }
  }
  await ctx.db
    .prepare('UPDATE provider_adapters SET status = ? WHERE id = ?')
    .bind(enabled ? 'enabled' : 'disabled', adapterId)
    .run()
  await appendAudit(ctx, {
    action: enabled ? 'adapter.enable' : 'adapter.disable',
    targetType: 'provider_adapter',
    targetId: adapterId,
    decision: 'allow',
  })
}

/* ------------------------------ Resolution (deny by default) ------------------------------ */

export interface Resolved {
  adapterId: string
  providerCode: string
  capabilityCode: string
  unitCost: number
}

/**
 * Pick an adapter for a venture-scoped call. EVERY condition must hold; otherwise the call is denied and audited.
 * Reserves quota atomically so concurrent calls cannot overspend.
 */
export async function resolveAdapter(
  ctx: Ctx,
  input: { ventureId: string; capabilityCode: string; scope: string },
): Promise<Resolved> {
  const venture = await authorizeVenture(ctx, input.ventureId, 'task:execute')
  const denyWith = async (reason: string): Promise<never> => {
    await appendAudit(ctx, {
      ventureId: venture.id,
      action: 'capability.resolve',
      targetType: 'capability',
      targetId: input.capabilityCode,
      decision: 'deny',
      evidenceRef: reason,
    })
    throw new AppError(
      reason === 'kill_switch' ? 'kill_switch_active' : 'policy_denied',
      `Capability unavailable: ${reason}`,
      { details: { code: reason } },
    )
  }
  const halted = await haltState(ctx, venture.id)
  if (halted.global || halted.venture) return denyWith('kill_switch')
  const cap = await ctx.db
    .prepare('SELECT * FROM capabilities WHERE organization_id = ? AND code = ?')
    .bind(ctx.orgId, input.capabilityCode)
    .first<CapabilityRow>()
  if (!cap) return denyWith('unknown_capability')
  if (!cap.enabled) return denyWith('capability_disabled')
  if (cap.killed) return denyWith('capability_killed')
  if (!json<string[]>(cap.data_classes, []).includes(venture.data_classification))
    return denyWith('capability_data_class')

  const { results } = await ctx.db
    .prepare(
      `SELECT a.*, p.code AS pcode, p.status AS pstatus, p.kind AS pkind, p.cost_class AS pcost, p.killed AS pkilled, p.quota_units AS quota, p.used_units AS used
       FROM provider_adapters a JOIN providers p ON p.id = a.provider_id WHERE a.organization_id = ? AND a.capability_id = ? ORDER BY a.unit_cost, a.id`,
    )
    .bind(ctx.orgId, cap.id)
    .all<
      AdapterRow & {
        pcode: string
        pstatus: ProviderStatus
        pkind: string
        pcost: string
        pkilled: number
        quota: number
        used: number
      }
    >()
  let lastReason = 'no_adapter'
  for (const a of results) {
    if (a.status !== 'enabled') {
      lastReason = 'adapter_disabled'
      continue
    }
    if (a.pstatus !== 'enabled' && a.pstatus !== 'monitored') {
      lastReason = 'provider_not_enabled'
      continue
    }
    if (a.pkilled) {
      lastReason = 'provider_killed'
      continue
    }
    if (a.pkind !== 'mock' && !LIVE_PROVIDERS_ALLOWED) {
      lastReason = 'live_provider_disabled'
      continue
    }
    if (a.pcost !== 'free') {
      lastReason = 'cost_not_free'
      continue
    }
    if (!json<string[]>(a.scopes, []).includes(input.scope)) {
      lastReason = 'scope_not_granted'
      continue
    }
    if (!json<string[]>(a.data_classes, []).includes(venture.data_classification)) {
      lastReason = 'adapter_data_class'
      continue
    }
    const r = await ctx.db
      .prepare(
        'UPDATE providers SET used_units = used_units + ? WHERE id = ? AND used_units + ? <= quota_units',
      )
      .bind(a.unit_cost, a.provider_id, a.unit_cost)
      .run()
    if (r.meta.changes !== 1) {
      lastReason = 'quota_exhausted'
      continue
    }
    await appendAudit(ctx, {
      ventureId: venture.id,
      action: 'capability.resolve',
      targetType: 'capability',
      targetId: input.capabilityCode,
      decision: 'allow',
      evidenceRef: `${a.pcode}`,
    })
    return { adapterId: a.id, providerCode: a.pcode, capabilityCode: cap.code, unitCost: a.unit_cost }
  }
  return denyWith(lastReason)
}

export async function recordUsage(
  ctx: Ctx,
  ventureId: string,
  adapterId: string,
  units: number,
  requestHash: string,
): Promise<void> {
  await ctx.db
    .prepare(
      'INSERT INTO provider_usage (id, organization_id, venture_id, adapter_id, units, request_hash, created_at) VALUES (?,?,?,?,?,?,?)',
    )
    .bind(newId('use', ctx.clock()), ctx.orgId, ventureId, adapterId, units, requestHash, nowIso(ctx))
    .run()
}

export async function listRegistry(ctx: Ctx) {
  need(ctx)
  const [capabilities, providers, adapters] = await Promise.all([
    ctx.db
      .prepare('SELECT * FROM capabilities WHERE organization_id = ? ORDER BY code')
      .bind(ctx.orgId)
      .all<CapabilityRow>(),
    ctx.db
      .prepare('SELECT * FROM providers WHERE organization_id = ? ORDER BY code')
      .bind(ctx.orgId)
      .all<ProviderRow>(),
    ctx.db
      .prepare(
        'SELECT a.id, a.status, a.scopes, a.data_classes, a.unit_cost, (a.config_ref IS NOT NULL) AS has_config_ref, p.code AS provider_code, c.code AS capability_code FROM provider_adapters a JOIN providers p ON p.id = a.provider_id JOIN capabilities c ON c.id = a.capability_id WHERE a.organization_id = ? ORDER BY p.code, c.code',
      )
      .bind(ctx.orgId)
      .all(),
  ])
  return { capabilities: capabilities.results, providers: providers.results, adapters: adapters.results }
}
