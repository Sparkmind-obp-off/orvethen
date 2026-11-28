import type { Ctx } from '../lib/context'
import type { Db, Stmt } from '../lib/db'
import { AppError } from '../lib/errors'
import { type AuditInput, type AuditRow, buildAuditStatements } from './audit'

/**
 * Precondition evaluated INSIDE the transaction. If `condition` is false the whole batch is rolled back and
 * commit() throws `conflict`. `condition` is a trusted SQL fragment (never user input); values go in `params`.
 */
export function guard(db: Db, condition: string, ...params: unknown[]): Stmt {
  return db
    .prepare(`INSERT INTO tx_guard (precondition_ok) SELECT 0 WHERE NOT (${condition})`)
    .bind(...params)
}

const MAX_ATTEMPTS = 40

export interface CommitOptions {
  /** Message when a guard fails (state changed between read and write). */
  conflictMessage?: string
}

/**
 * Execute state-changing statements AND their audit evidence as ONE atomic D1 batch.
 * - All statements and audit rows commit together, or none do (no orphaned instances, no un-audited mutation,
 *   no audit entry for a mutation that did not happen).
 * - A failed guard => AppError('conflict', retryable).
 * - An audit sequence race (another writer appended first) rebuilds the audit rows and retries the whole batch;
 *   this is safe because a failed batch has changed nothing.
 * - Any other error (e.g. UNIQUE on a domain table) propagates untouched so callers can map it.
 */
export async function commit(
  ctx: Ctx,
  stmts: Stmt[],
  audits: AuditInput | AuditInput[],
  opts: CommitOptions = {},
): Promise<AuditRow[]> {
  const list = Array.isArray(audits) ? audits : [audits]
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const built = await buildAuditStatements(ctx, list)
    try {
      await ctx.db.batch([...stmts, ...built.stmts])
      return built.rows
    } catch (e) {
      const m = String(e)
      if (/precondition_ok/.test(m))
        throw new AppError('conflict', opts.conflictMessage ?? 'State changed concurrently', {
          retryable: true,
        })
      if (/UNIQUE/i.test(m) && /audit_events/.test(m)) {
        // Lost the audit-sequence race: yield briefly (jittered) so the winner finishes, then rebuild and retry.
        await new Promise((r) => setTimeout(r, Math.floor(Math.random() * Math.min(1 + attempt, 8))))
        continue
      }
      throw e
    }
  }
  throw new AppError('internal', 'Unable to commit atomically', { retryable: true })
}
