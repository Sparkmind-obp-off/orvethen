import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTVerifyGetKey } from 'jose'
import type { IdentityProvider, IdentityResult } from './types'

export const ACCESS_HEADER = 'cf-access-jwt-assertion'
const TEAM_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/
const CLOCK_TOLERANCE_SECONDS = 30

export interface AccessProviderOptions {
  /** e.g. "myteam.cloudflareaccess.com" (no scheme). */
  teamDomain: string
  /** Application Audience (AUD) tag of the Access application protecting this hostname. */
  audience: string
  /** Explicit founder allowlist (lower-cased). Empty list rejects everyone. */
  allowedEmails: readonly string[]
  clock: () => Date
  /** Test seam: inject a key resolver. Production uses the remote Access JWKS. */
  keys?: JWTVerifyGetKey
}

export function isValidTeamDomain(v: string | undefined): v is string {
  return typeof v === 'string' && TEAM_DOMAIN_RE.test(v)
}

const jwksCache = new Map<string, JWTVerifyGetKey>()

/** Remote JWKS is cached per isolate; jose handles cache expiry, cooldown and key rotation (kid refetch). */
function remoteKeys(teamDomain: string): JWTVerifyGetKey {
  let k = jwksCache.get(teamDomain)
  if (!k) {
    k = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`), {
      timeoutDuration: 3_000,
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
    })
    jwksCache.set(teamDomain, k)
  }
  return k
}

export function createAccessProvider(opts: AccessProviderOptions): IdentityProvider {
  if (!isValidTeamDomain(opts.teamDomain)) throw new Error('Invalid Access team domain')
  if (!opts.audience || opts.audience.length < 16) throw new Error('Invalid Access audience')
  const issuer = `https://${opts.teamDomain}`
  const allowed = new Set(opts.allowedEmails.map((e) => e.trim().toLowerCase()).filter(Boolean))
  const keys = opts.keys ?? remoteKeys(opts.teamDomain)

  return {
    name: 'cloudflare-access',
    async authenticate(req: Request): Promise<IdentityResult> {
      const token = req.headers.get(ACCESS_HEADER)
      if (!token) return { ok: false, reason: 'missing_token' }
      try {
        const { payload } = await jwtVerify(token, keys, {
          issuer,
          audience: opts.audience,
          algorithms: ['RS256'],
          currentDate: opts.clock(),
          clockTolerance: CLOCK_TOLERANCE_SECONDS,
          requiredClaims: ['sub', 'exp', 'iss', 'aud'],
        })
        const sub = payload.sub
        const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : ''
        // Service-token JWTs carry no end-user email and are not a human founder session.
        if (typeof sub !== 'string' || !sub || sub.length > 256 || !email || email.length > 320)
          return { ok: false, reason: 'invalid_claims' }
        if (payload.type !== undefined && payload.type !== 'app')
          return { ok: false, reason: 'invalid_claims' }
        if (!allowed.has(email)) return { ok: false, reason: 'email_not_allowed' }
        return { ok: true, identity: { subject: sub, email, provider: 'cloudflare-access' } }
      } catch (e) {
        // JWKS network failure also lands here: fail closed, never fall back to trusting the header.
        void (e instanceof joseErrors.JOSEError)
        return { ok: false, reason: 'invalid_token' }
      }
    },
  }
}
