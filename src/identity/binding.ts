import { appendAudit } from '../domain/audit'
import { ensureDepartments } from '../domain/organization'
import { resolveCtx } from '../lib/context'
import type { Clock, Db } from '../lib/db'
import { AppError } from '../lib/errors'
import { newId } from '../lib/ids'
import type { VerifiedIdentity } from './types'

/**
 * Map a verified external identity to a local principal id.
 *
 *  - Known subject            -> its bound principal (role/scope are re-read from D1 afterwards).
 *  - Unknown subject, EMPTY installation -> one-time founder bootstrap (the identity already passed the
 *    explicit founder allowlist in the provider). Atomic and race-safe.
 *  - Unknown subject, existing installation -> refused. There is no self-registration.
 */
export async function principalForIdentity(
  db: Db,
  clock: Clock,
  identity: VerifiedIdentity,
  requestId: string,
): Promise<string> {
  const found = await lookup(db, identity.subject)
  if (found) return found
  return bootstrapFounder(db, clock, identity, requestId)
}

async function lookup(db: Db, subject: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT id FROM principals WHERE external_subject = ? AND type = 'human'")
    .bind(subject)
    .first<{ id: string }>()
  return row?.id ?? null
}

async function bootstrapFounder(
  db: Db,
  clock: Clock,
  identity: VerifiedIdentity,
  requestId: string,
): Promise<string> {
  const ts = clock().toISOString()
  const orgId = newId('org', clock())
  const pid = newId('prn', clock())
  const mid = newId('mem', clock())
  // Each statement is conditional on the installation still being empty / our own org existing, and the
  // whole batch is atomic, so two simultaneous first logins cannot create two organizations.
  await db.batch([
    db
      .prepare(
        `INSERT INTO organizations (id, name, is_demo, created_at)
         SELECT ?, 'ORVETHEN', 0, ? WHERE NOT EXISTS (SELECT 1 FROM organizations)`,
      )
      .bind(orgId, ts),
    db
      .prepare(
        `INSERT INTO principals (id, organization_id, type, display_name, external_subject, created_at)
         SELECT ?, ?, 'human', 'Founder', ?, ? WHERE EXISTS (SELECT 1 FROM organizations WHERE id = ?)`,
      )
      .bind(pid, orgId, identity.subject, ts, orgId),
    db
      .prepare(
        `INSERT INTO memberships (id, principal_id, organization_id, role, created_at)
         SELECT ?, ?, ?, 'founder', ? WHERE EXISTS (SELECT 1 FROM principals WHERE id = ?)`,
      )
      .bind(mid, pid, orgId, ts, pid),
  ])
  const bound = await lookup(db, identity.subject)
  if (!bound) throw new AppError('forbidden', 'No local account is bound to this identity')
  if (bound === pid) {
    const ctx = await resolveCtx(db, clock, pid, requestId)
    await ensureDepartments(ctx)
    await appendAudit(ctx, {
      action: 'identity.bootstrap_founder',
      targetType: 'principal',
      targetId: pid,
      decision: 'allow',
      payload: { provider: identity.provider },
    })
  }
  return bound
}
