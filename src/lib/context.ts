import { AppError } from './errors'
import type { Clock, Db } from './db'

export type OrgRole = 'founder' | 'executive' | 'member' | 'auditor'
export type ActorType = 'human' | 'system' | 'agent'

/** Server-resolved request context. Never built from client-supplied organization/venture ids. */
export interface Ctx {
  db: Db
  clock: Clock
  requestId: string
  orgId: string
  principalId: string
  actorType: ActorType
  orgRole: OrgRole
  actorInstanceId?: string
}

export const nowIso = (ctx: Pick<Ctx, 'clock'>) => ctx.clock().toISOString()

export function requireFounder(ctx: Ctx): void {
  if (ctx.orgRole !== 'founder' || ctx.actorType !== 'human') {
    throw new AppError('forbidden', 'Founder authority required')
  }
}

/** Resolve context from an authenticated principal id, reading role from the database (never from a token). */
export async function resolveCtx(db: Db, clock: Clock, principalId: string, requestId: string): Promise<Ctx> {
  const row = await db
    .prepare(
      `SELECT p.id AS pid, p.type AS type, m.organization_id AS org, m.role AS role
       FROM principals p JOIN memberships m ON m.principal_id = p.id AND m.status = 'active'
       JOIN organizations o ON o.id = m.organization_id AND o.status = 'active'
       WHERE p.id = ? AND p.status = 'active'`,
    )
    .bind(principalId)
    .first<{ pid: string; type: ActorType; org: string; role: OrgRole }>()
  if (!row) throw new AppError('unauthenticated', 'Unknown or inactive principal')
  return {
    db,
    clock,
    requestId,
    orgId: row.org,
    principalId: row.pid,
    actorType: row.type,
    orgRole: row.role,
  }
}
