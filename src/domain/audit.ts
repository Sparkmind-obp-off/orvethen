import type { Ctx } from '../lib/context'
import { nowIso } from '../lib/context'
import type { Db, Stmt } from '../lib/db'
import { AppError } from '../lib/errors'
import { canonicalJson, hashPayload, sha256Hex } from '../lib/hash'
import { newId } from '../lib/ids'

export type AuditDecision = 'allow' | 'deny' | 'approval_required' | 'n/a'

export interface AuditInput {
  ventureId?: string | null
  action: string
  targetType: string
  targetId: string
  decision?: AuditDecision
  approvalId?: string | null
  /** Hashed, never stored raw. */
  payload?: unknown
  evidenceRef?: string | null
}

export interface AuditRow {
  id: string
  organization_id: string
  venture_id: string | null
  seq: number
  actor_id: string
  actor_type: string
  action: string
  target_type: string
  target_id: string
  decision: AuditDecision
  approval_id: string | null
  payload_hash: string | null
  evidence_ref: string | null
  request_id: string
  occurred_at: string
  prev_hash: string
  hash: string
}

const GENESIS = '0'.repeat(64)

function chainBody(r: Omit<AuditRow, 'hash'>) {
  return canonicalJson(r)
}

/**
 * Build INSERT statements for one or more audit events chained from the CURRENT head, without executing them.
 * Used to commit audit evidence in the SAME D1 batch as the state change it describes (see commit()).
 * If another writer appends first, the batch fails on UNIQUE(organization_id, seq) and commit() rebuilds.
 */
export async function buildAuditStatements(
  ctx: Ctx,
  inputs: AuditInput[],
): Promise<{ stmts: Stmt[]; rows: AuditRow[] }> {
  const last = await ctx.db
    .prepare('SELECT seq, hash FROM audit_events WHERE organization_id = ? ORDER BY seq DESC LIMIT 1')
    .bind(ctx.orgId)
    .first<{ seq: number; hash: string }>()
  let seq = last?.seq ?? 0
  let prev = last?.hash ?? GENESIS
  const stmts: Stmt[] = []
  const rows: AuditRow[] = []
  for (const input of inputs) {
    const payloadHash = input.payload === undefined ? null : await hashPayload(input.payload)
    const base: Omit<AuditRow, 'hash'> = {
      id: newId('aud', ctx.clock()),
      organization_id: ctx.orgId,
      venture_id: input.ventureId ?? null,
      seq: ++seq,
      actor_id: ctx.actorInstanceId ?? ctx.principalId,
      actor_type: ctx.actorType,
      action: input.action,
      target_type: input.targetType,
      target_id: input.targetId,
      decision: input.decision ?? 'n/a',
      approval_id: input.approvalId ?? null,
      payload_hash: payloadHash,
      evidence_ref: input.evidenceRef ?? null,
      request_id: ctx.requestId,
      occurred_at: nowIso(ctx),
      prev_hash: prev,
    }
    const hash = await sha256Hex(chainBody(base))
    prev = hash
    rows.push({ ...base, hash })
    stmts.push(
      ctx.db
        .prepare(
          `INSERT INTO audit_events (id, organization_id, venture_id, seq, actor_id, actor_type, action, target_type,
             target_id, decision, approval_id, payload_hash, evidence_ref, request_id, occurred_at, prev_hash, hash)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          base.id,
          base.organization_id,
          base.venture_id,
          base.seq,
          base.actor_id,
          base.actor_type,
          base.action,
          base.target_type,
          base.target_id,
          base.decision,
          base.approval_id,
          base.payload_hash,
          base.evidence_ref,
          base.request_id,
          base.occurred_at,
          base.prev_hash,
          hash,
        ),
    )
  }
  return { stmts, rows }
}

/** Append a single audit event (its own atomic statement). For state changes use commit() instead. */
export async function appendAudit(ctx: Ctx, input: AuditInput): Promise<AuditRow> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { stmts, rows } = await buildAuditStatements(ctx, [input])
    try {
      await (stmts[0] as Stmt).run()
      return rows[0] as AuditRow
    } catch (e) {
      if (!/UNIQUE|constraint/i.test(String(e))) throw e
      // sequence race: retry with fresh head
    }
  }
  throw new AppError('internal', 'Unable to append audit event', { retryable: true })
}

export interface ChainVerification {
  ok: boolean
  checked: number
  brokenAtSeq?: number
  reason?: string
}

export async function verifyAuditChain(ctx: Ctx): Promise<ChainVerification> {
  if (ctx.orgRole !== 'founder' && ctx.orgRole !== 'auditor')
    throw new AppError('forbidden', 'Auditor or founder required')
  return verifyChainForOrg(ctx.db, ctx.orgId)
}

export async function auditHead(db: Db, orgId: string): Promise<{ seq: number; hash: string } | null> {
  return db
    .prepare('SELECT seq, hash FROM audit_events WHERE organization_id = ? ORDER BY seq DESC LIMIT 1')
    .bind(orgId)
    .first<{ seq: number; hash: string }>()
}

/** System-level full-chain verification (no user context). Callers are responsible for authorization. */
export async function verifyChainForOrg(db: Db, orgId: string): Promise<ChainVerification> {
  const { results } = await db
    .prepare('SELECT * FROM audit_events WHERE organization_id = ? ORDER BY seq ASC')
    .bind(orgId)
    .all<AuditRow>()
  let prev = GENESIS
  let expectedSeq = 1
  for (const row of results) {
    if (row.seq !== expectedSeq)
      return { ok: false, checked: expectedSeq - 1, brokenAtSeq: row.seq, reason: 'sequence gap' }
    if (row.prev_hash !== prev)
      return { ok: false, checked: expectedSeq - 1, brokenAtSeq: row.seq, reason: 'prev_hash mismatch' }
    const { hash, ...rest } = row
    if ((await sha256Hex(chainBody(rest))) !== hash) {
      return { ok: false, checked: expectedSeq - 1, brokenAtSeq: row.seq, reason: 'hash mismatch' }
    }
    prev = hash
    expectedSeq++
  }
  return { ok: true, checked: results.length }
}
