import { auditHead, verifyChainForOrg } from '../domain/audit'
import { canonicalJson, timingSafeEqual } from '../lib/hash'
import type { Clock, Db } from '../lib/db'
import { AnchorMalformedError, type AnchorCheckpoint, type AuditAnchorProvider } from './types'

const enc = new TextEncoder()
export const MIN_SIGNING_KEY_LENGTH = 32

async function hmacHex(key: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data)))
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const signedBody = (c: Omit<AnchorCheckpoint, 'sig'>) =>
  canonicalJson({ v: c.v, org: c.org, seq: c.seq, head: c.head, at: c.at })

export async function signCheckpoint(
  key: string,
  c: { org: string; seq: number; head: string; at: string },
): Promise<AnchorCheckpoint> {
  if (!key || key.length < MIN_SIGNING_KEY_LENGTH) throw new Error('anchor signing key missing or too short')
  const base = { v: 1 as const, ...c }
  return { ...base, sig: await hmacHex(key, signedBody(base)) }
}

/** Untrusted-input parser: anything unexpected yields null (treated as a bad/forged checkpoint by callers). */
export function parseCheckpoint(raw: unknown): AnchorCheckpoint | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (
    r.v !== 1 ||
    typeof r.org !== 'string' ||
    typeof r.head !== 'string' ||
    !/^[0-9a-f]{64}$/.test(r.head) ||
    typeof r.at !== 'string' ||
    typeof r.sig !== 'string' ||
    !/^[0-9a-f]{64}$/.test(r.sig) ||
    !Number.isInteger(r.seq) ||
    (r.seq as number) < 1
  )
    return null
  return { v: 1, org: r.org, seq: r.seq as number, head: r.head, at: r.at, sig: r.sig }
}

export async function checkpointSignatureValid(key: string, c: AnchorCheckpoint): Promise<boolean> {
  return timingSafeEqual(c.sig, await hmacHex(key, signedBody(c)))
}

export type AnchorVerdict =
  | { status: 'ok'; anchorSeq: number; headSeq: number; anchoredAt: string }
  | { status: 'no_anchor'; headSeq: number }
  | { status: 'tampered'; reason: string }
  | { status: 'unavailable'; reason: string }

/**
 * Compare the D1 chain with the latest EXTERNAL checkpoint.
 * The row at the anchored sequence must still exist with exactly the anchored hash. Because every row's hash
 * covers prev_hash, matching that single hash also binds all earlier history.
 * D1 head BEHIND the anchor (rollback/truncation) or a different hash (rewrite) => tampered.
 */
export async function verifyAgainstAnchor(
  db: Db,
  provider: AuditAnchorProvider,
  signingKey: string,
  org: string,
): Promise<AnchorVerdict> {
  let cp: AnchorCheckpoint | null
  try {
    cp = await provider.latest(org)
  } catch (e) {
    // A present-but-unparseable newest checkpoint is evidence of tampering, not an outage.
    if (e instanceof AnchorMalformedError)
      return { status: 'tampered', reason: 'newest checkpoint is malformed' }
    return { status: 'unavailable', reason: 'anchor destination unreachable' }
  }
  const head = await auditHead(db, org)
  if (!cp) return { status: 'no_anchor', headSeq: head?.seq ?? 0 }
  if (cp.org !== org) return { status: 'tampered', reason: 'checkpoint organization mismatch' }
  if (!(await checkpointSignatureValid(signingKey, cp)))
    return { status: 'tampered', reason: 'checkpoint signature invalid' }
  if (!head || head.seq < cp.seq)
    return {
      status: 'tampered',
      reason: 'audit chain is behind the external anchor (rollback or truncation)',
    }
  const row = await db
    .prepare('SELECT hash FROM audit_events WHERE organization_id = ? AND seq = ?')
    .bind(org, cp.seq)
    .first<{ hash: string }>()
  if (!row || row.hash !== cp.head)
    return { status: 'tampered', reason: `audit chain differs from the external anchor at seq ${cp.seq}` }
  return { status: 'ok', anchorSeq: cp.seq, headSeq: head.seq, anchoredAt: cp.at }
}

export type PublishResult =
  | { published: true; seq: number }
  | { published: false; reason: 'empty_chain' | 'already_anchored' | 'chain_invalid' }

/** Publish the current head. Refuses to bless a chain whose own hashes do not verify. */
export async function publishCheckpoint(
  db: Db,
  provider: AuditAnchorProvider,
  signingKey: string,
  org: string,
  clock: Clock,
  newId: () => string,
): Promise<PublishResult> {
  const head = await auditHead(db, org)
  if (!head) return { published: false, reason: 'empty_chain' }
  const last = await db
    .prepare('SELECT seq FROM audit_anchor_log WHERE organization_id = ? ORDER BY seq DESC LIMIT 1')
    .bind(org)
    .first<{ seq: number }>()
  if (last && last.seq >= head.seq) return { published: false, reason: 'already_anchored' }
  const v = await verifyChainForOrg(db, org)
  if (!v.ok) return { published: false, reason: 'chain_invalid' }
  const at = clock().toISOString()
  const cp = await signCheckpoint(signingKey, { org, seq: head.seq, head: head.hash, at })
  await provider.publish(cp)
  await db
    .prepare(
      'INSERT OR IGNORE INTO audit_anchor_log (id, organization_id, seq, head_hash, provider, anchored_at) VALUES (?,?,?,?,?,?)',
    )
    .bind(newId(), org, cp.seq, cp.head, provider.name, at)
    .run()
  return { published: true, seq: cp.seq }
}
