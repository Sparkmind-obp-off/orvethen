/**
 * External audit anchor.
 *
 * A checkpoint commits to the audit chain head of ONE organization at a point in time. It contains NO event
 * payloads, actor names or venture data: only org scope, sequence number, head hash, timestamp and an HMAC
 * signature made with a key that lives only as a Worker secret (separate from the D1 database and from the
 * credential used to write to the anchor destination).
 */
export interface AnchorCheckpoint {
  v: 1
  org: string
  seq: number
  head: string
  at: string
  sig: string
}

export interface AuditAnchorProvider {
  readonly name: string
  /** Append a checkpoint. MUST NOT overwrite an existing checkpoint for the same (org, seq). */
  publish(cp: AnchorCheckpoint): Promise<void>
  /** Latest checkpoint for the organization, or null if none exists. Throws if the destination is unreachable. */
  latest(org: string): Promise<AnchorCheckpoint | null>
}

/** Thrown by a provider when the newest stored checkpoint exists but cannot be parsed: treated as tampering. */
export class AnchorMalformedError extends Error {
  constructor() {
    super('anchor checkpoint malformed')
    this.name = 'AnchorMalformedError'
  }
}
