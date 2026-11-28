/**
 * Provider-neutral identity boundary.
 *
 * An IdentityProvider answers ONE question: "who is the external user behind this request?".
 * It never decides organization role, venture scope or permissions - those stay database-authoritative
 * (see resolveCtx / authorizeVenture). Claims such as roles or groups inside an upstream token are ignored.
 */
export interface VerifiedIdentity {
  /** Stable, provider-issued subject identifier (the binding key for principals.external_subject). */
  subject: string
  /** Lower-cased email from the verified token. */
  email: string
  /** Provider label, for audit context only. */
  provider: string
}

export type IdentityFailure = 'missing_token' | 'invalid_token' | 'email_not_allowed' | 'invalid_claims'

export type IdentityResult = { ok: true; identity: VerifiedIdentity } | { ok: false; reason: IdentityFailure }

export interface IdentityProvider {
  readonly name: string
  /** Must fail closed: any doubt returns { ok: false }. Never throws for bad input. */
  authenticate(req: Request): Promise<IdentityResult>
}
