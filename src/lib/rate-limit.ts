import type { Clock, Db } from './db'
import { sha256Hex } from './hash'

export interface RateDecision {
  allowed: boolean
  /** Seconds until the current window ends (only meaningful when denied). */
  retryAfterSeconds: number
}

export interface RateLimiter {
  /** Throws if storage cannot make a decision; callers decide fail-open/closed per route class. */
  hit(scope: string, subject: string, limit: number, windowMs: number): Promise<RateDecision>
}

export interface D1LimiterOptions {
  /** Salt for subject hashing (privacy: raw IPs / ids are never stored). */
  salt?: string
  /** Probability (0..1) that a call also deletes a bounded batch of expired rows. */
  cleanupProbability?: number
  cleanupBatch?: number
  random?: () => number
}

/**
 * Cross-isolate fixed-window limiter on D1.
 *
 * One statement per decision: an atomic UPSERT. The conditional `DO UPDATE ... WHERE` means a request over the
 * limit performs NO write (so a flood cannot burn the D1 write quota beyond `limit` rows-written per bucket per
 * window). Stored window_start never moves backwards, so a lagging isolate clock cannot reset a window.
 *
 * Honest limits: fixed windows allow up to 2x burst at a window boundary; D1 is a single primary so enforcement is
 * exact per bucket, but it costs one D1 write per allowed request (see docs/security/M9 for quota math).
 */
export function createD1Limiter(db: Db, clock: Clock, opts: D1LimiterOptions = {}): RateLimiter {
  const salt = opts.salt ?? ''
  const random = opts.random ?? Math.random
  const pCleanup = opts.cleanupProbability ?? 1 / 64
  const batch = opts.cleanupBatch ?? 100

  return {
    async hit(scope, subject, limit, windowMs) {
      if (!scope || !subject) throw new Error('rate limit key missing')
      if (!(limit >= 1) || !(windowMs >= 1000)) throw new Error('invalid rate limit parameters')
      const now = clock().getTime()
      const windowStart = Math.floor(now / windowMs) * windowMs
      const bucket = `${scope}:${(await sha256Hex(`${salt}|${scope}|${subject}`)).slice(0, 32)}`
      const row = await db
        .prepare(
          `INSERT INTO rate_limits (bucket, window_start, hits, expires_at) VALUES (?1, ?2, 1, ?3)
           ON CONFLICT(bucket) DO UPDATE SET
             hits = CASE WHEN rate_limits.window_start < excluded.window_start THEN 1 ELSE rate_limits.hits + 1 END,
             window_start = MAX(rate_limits.window_start, excluded.window_start),
             expires_at = MAX(rate_limits.expires_at, excluded.expires_at)
           WHERE rate_limits.window_start < excluded.window_start OR rate_limits.hits < ?4
           RETURNING hits`,
        )
        .bind(bucket, windowStart, windowStart + windowMs * 2, limit)
        .first<{ hits: number }>()
      if (pCleanup > 0 && random() < pCleanup) {
        // Bounded, best-effort; never affects the decision.
        await db
          .prepare(
            'DELETE FROM rate_limits WHERE bucket IN (SELECT bucket FROM rate_limits WHERE expires_at < ? LIMIT ?)',
          )
          .bind(now, batch)
          .run()
          .catch(() => undefined)
      }
      if (row && row.hits <= limit) return { allowed: true, retryAfterSeconds: 0 }
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000)),
      }
    },
  }
}
