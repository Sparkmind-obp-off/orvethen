import type { Clock, Db } from '../lib/db'
import { newId } from '../lib/ids'
import { type AnchorVerdict, publishCheckpoint, verifyAgainstAnchor } from './checkpoint'
import { AnchorMalformedError, type AuditAnchorProvider } from './types'

export type IntegrityState =
  | { status: 'ok'; anchorSeq: number; headSeq: number; anchoredAt: string }
  | { status: 'no_anchor'; headSeq: number }
  | { status: 'tampered'; reason: string }
  | { status: 'unavailable'; reason: string }
  | { status: 'unconfigured' } // production without an anchor and without recorded risk acceptance
  | { status: 'risk_accepted' } // production without an anchor, operator accepted in writing
  | { status: 'disabled' } // local development only

export interface IntegrityGuard {
  /** `fresh` bypasses the per-isolate cache (explicit verification workflow). */
  check(org: string, fresh?: boolean): Promise<IntegrityState>
  /** Consequential (state-changing) operations are allowed only in these states. */
  allowsConsequential(s: IntegrityState): boolean
  /** Best-effort throttled publication of the current head. Never throws. */
  publishIfDue(org: string): Promise<void>
  /** Explicit publication (refuses when the chain is tampered/invalid). */
  publishNow(org: string): Promise<{ published: boolean; reason?: string }>
}

export interface GuardOptions {
  db: Db
  clock: Clock
  /** null => no external anchor configured. */
  anchor: { provider: AuditAnchorProvider; signingKey: string } | null
  mode: 'local' | 'production'
  riskAccepted?: boolean
  /** How long an `ok` verdict is trusted inside one isolate. */
  okTtlMs?: number
  /** How long an `unavailable` verdict is cached (avoid hammering the destination). */
  unavailableTtlMs?: number
  /** Minimum gap between automatic checkpoints. */
  minPublishIntervalMs?: number
}

const ALLOWED = new Set<IntegrityState['status']>(['ok', 'no_anchor', 'risk_accepted', 'disabled'])

export function createIntegrityGuard(o: GuardOptions): IntegrityGuard {
  const okTtl = o.okTtlMs ?? 60_000
  const unavailTtl = o.unavailableTtlMs ?? 10_000
  const minGap = o.minPublishIntervalMs ?? 30_000
  const cache = new Map<string, { at: number; state: IntegrityState }>()
  const sticky = new Set<string>() // a detected rewrite is never auto-cleared within an isolate

  const toState = (v: AnchorVerdict): IntegrityState => v

  async function compute(org: string): Promise<IntegrityState> {
    if (!o.anchor) {
      if (o.mode === 'local') return { status: 'disabled' }
      return o.riskAccepted ? { status: 'risk_accepted' } : { status: 'unconfigured' }
    }
    try {
      return toState(await verifyAgainstAnchor(o.db, o.anchor.provider, o.anchor.signingKey, org))
    } catch (e) {
      if (e instanceof AnchorMalformedError)
        return { status: 'tampered', reason: 'newest checkpoint is malformed' }
      return { status: 'unavailable', reason: 'verification failed' }
    }
  }

  const guard: IntegrityGuard = {
    async check(org, fresh = false) {
      const now = o.clock().getTime()
      if (sticky.has(org))
        return { status: 'tampered', reason: 'previously detected; restart does not clear it' }
      const hit = cache.get(org)
      if (!fresh && hit) {
        const ttl = hit.state.status === 'unavailable' ? unavailTtl : okTtl
        if (now - hit.at < ttl) return hit.state
      }
      const state = await compute(org)
      if (state.status === 'tampered') sticky.add(org)
      cache.set(org, { at: now, state })
      return state
    },
    allowsConsequential: (s) => ALLOWED.has(s.status),

    async publishNow(org) {
      if (!o.anchor) return { published: false, reason: 'no_anchor_configured' }
      const s = await guard.check(org, true)
      if (s.status === 'tampered') return { published: false, reason: 'tampered' }
      if (s.status === 'unavailable') return { published: false, reason: 'unavailable' }
      try {
        const r = await publishCheckpoint(o.db, o.anchor.provider, o.anchor.signingKey, org, o.clock, () =>
          newId('anc', o.clock()),
        )
        cache.delete(org)
        return r.published ? { published: true } : { published: false, reason: r.reason }
      } catch {
        return { published: false, reason: 'publish_failed' }
      }
    },

    async publishIfDue(org) {
      if (!o.anchor) return
      try {
        const last = await o.db
          .prepare(
            'SELECT anchored_at FROM audit_anchor_log WHERE organization_id = ? ORDER BY seq DESC LIMIT 1',
          )
          .bind(org)
          .first<{ anchored_at: string }>()
        if (last && o.clock().getTime() - Date.parse(last.anchored_at) < minGap) return
        await guard.publishNow(org)
      } catch {
        // best effort: failure to anchor is surfaced by check() on the next consequential request
      }
    },
  }
  return guard
}
