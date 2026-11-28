import { isValidTeamDomain } from './identity/cloudflare-access'
import { MIN_SECRET_LENGTH } from './api/session'

/** Raw Worker environment as delivered by Cloudflare (all optional; validated below). */
export interface RawEnv {
  /** Must be exactly "local" for development semantics. Anything else (including unset) is production. */
  ORVETHEN_ENV?: string
  DEV_AUTH?: string
  SESSION_SECRET?: string
  ACCESS_TEAM_DOMAIN?: string
  ACCESS_AUD?: string
  /** Comma-separated founder email allowlist (restricted configuration). */
  FOUNDER_EMAILS?: string
  /** Audit anchor (see src/audit-anchor). */
  ANCHOR_REPO?: string
  ANCHOR_TOKEN?: string
  ANCHOR_BRANCH?: string
  /** HMAC key (>=32 chars) signing checkpoints. Separate secret from SESSION_SECRET and from ANCHOR_TOKEN. */
  ANCHOR_SIGNING_KEY?: string
  /** Operator-recorded written acceptance of running without a working anchor. Must be the exact literal. */
  ANCHOR_RISK_ACCEPTED?: string
}

export type RuntimeConfig =
  | {
      ok: true
      mode: 'local'
      sessionSecret: string | undefined
      devAuth: boolean
    }
  | {
      ok: true
      mode: 'production'
      sessionSecret: string
      access: { teamDomain: string; audience: string; allowedEmails: string[] }
      anchor: { repo: string; token: string; branch: string; signingKey: string } | null
      anchorRiskAccepted: boolean
    }
  | { ok: false; problems: string[] }

const EMAIL_RE = /^[^\s@*]+@[^\s@*]+\.[^\s@*]+$/
export const ANCHOR_RISK_LITERAL = 'I_ACCEPT_UNANCHORED_AUDIT_RISK'

/**
 * Fail-closed configuration. Production is the DEFAULT: only the exact string "local" enables development
 * behaviour, so a missing, misspelled or malformed ORVETHEN_ENV can never enable dev login.
 */
export function loadConfig(env: RawEnv): RuntimeConfig {
  if (env.ORVETHEN_ENV === 'local') {
    return {
      ok: true,
      mode: 'local',
      sessionSecret: env.SESSION_SECRET,
      devAuth: env.DEV_AUTH === '1',
    }
  }
  const problems: string[] = []
  if (env.DEV_AUTH !== undefined && env.DEV_AUTH !== '')
    problems.push('DEV_AUTH must not be set in production')
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < MIN_SECRET_LENGTH)
    problems.push('SESSION_SECRET missing or too short')
  if (!isValidTeamDomain(env.ACCESS_TEAM_DOMAIN)) problems.push('ACCESS_TEAM_DOMAIN missing or invalid')
  if (!env.ACCESS_AUD || env.ACCESS_AUD.length < 16) problems.push('ACCESS_AUD missing or invalid')
  const emails = (env.FOUNDER_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
  if (emails.length === 0 || emails.length > 5 || emails.some((e) => !EMAIL_RE.test(e)))
    problems.push('FOUNDER_EMAILS missing or invalid')
  // Partial anchor configuration is a misconfiguration, not "no anchor": refuse rather than silently degrade.
  const anchorParts = [env.ANCHOR_REPO, env.ANCHOR_TOKEN, env.ANCHOR_SIGNING_KEY].filter(Boolean).length
  if (anchorParts > 0 && anchorParts < 3) problems.push('ANCHOR_* configuration incomplete')
  if (env.ANCHOR_REPO && !/^[\w.-]+\/[\w.-]+$/.test(env.ANCHOR_REPO)) problems.push('ANCHOR_REPO invalid')
  if (env.ANCHOR_SIGNING_KEY && env.ANCHOR_SIGNING_KEY.length < 32)
    problems.push('ANCHOR_SIGNING_KEY too short')
  if (env.ANCHOR_SIGNING_KEY && env.ANCHOR_SIGNING_KEY === env.SESSION_SECRET)
    problems.push('ANCHOR_SIGNING_KEY must differ from SESSION_SECRET')
  if (problems.length > 0) return { ok: false, problems }
  const anchor =
    anchorParts === 3
      ? {
          repo: env.ANCHOR_REPO as string,
          token: env.ANCHOR_TOKEN as string,
          branch: env.ANCHOR_BRANCH || 'main',
          signingKey: env.ANCHOR_SIGNING_KEY as string,
        }
      : null
  return {
    ok: true,
    mode: 'production',
    sessionSecret: env.SESSION_SECRET as string,
    access: {
      teamDomain: env.ACCESS_TEAM_DOMAIN as string,
      audience: env.ACCESS_AUD as string,
      allowedEmails: emails,
    },
    anchor,
    anchorRiskAccepted: env.ANCHOR_RISK_ACCEPTED === ANCHOR_RISK_LITERAL,
  }
}
