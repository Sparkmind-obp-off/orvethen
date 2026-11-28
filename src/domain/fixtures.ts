import type { Clock, Db } from '../lib/db'
import { newId } from '../lib/ids'

/** SYNTHETIC DEMO DATA ONLY. No real venture, customer, or credential. Every record is flagged is_demo=1. */
export interface DemoSeed {
  orgId: string
  founderId: string
  execId: string
  memberId: string
  auditorId: string
  otherOrgId: string
  otherFounderId: string
  ventureA: string
  ventureB: string
}

export async function seedDemo(db: Db, clock: Clock): Promise<DemoSeed> {
  const ts = () => clock().toISOString()
  const orgId = newId('org', clock())
  const otherOrgId = newId('org', clock())
  const ids = {
    founderId: newId('prn', clock()),
    execId: newId('prn', clock()),
    memberId: newId('prn', clock()),
    auditorId: newId('prn', clock()),
    otherFounderId: newId('prn', clock()),
    ventureA: newId('ven', clock()),
    ventureB: newId('ven', clock()),
  }
  await db
    .prepare('INSERT INTO organizations (id,name,is_demo,created_at) VALUES (?,?,1,?)')
    .bind(orgId, 'Demo OPC (synthetic)', ts())
    .run()
  await db
    .prepare('INSERT INTO organizations (id,name,is_demo,created_at) VALUES (?,?,1,?)')
    .bind(otherOrgId, 'Other Demo OPC (synthetic)', ts())
    .run()
  const people: Array<[string, string, string, string, string]> = [
    [ids.founderId, orgId, 'human', 'Demo Founder', 'founder'],
    [ids.execId, orgId, 'human', 'Demo Executive', 'executive'],
    [ids.memberId, orgId, 'human', 'Demo Member', 'member'],
    [ids.auditorId, orgId, 'human', 'Demo Auditor', 'auditor'],
    [ids.otherFounderId, otherOrgId, 'human', 'Other Demo Founder', 'founder'],
  ]
  for (const [id, org, type, name, role] of people) {
    await db
      .prepare('INSERT INTO principals (id,organization_id,type,display_name,created_at) VALUES (?,?,?,?,?)')
      .bind(id, org, type, name, ts())
      .run()
    await db
      .prepare('INSERT INTO memberships (id,principal_id,organization_id,role,created_at) VALUES (?,?,?,?,?)')
      .bind(newId('mem', clock()), id, org, role, ts())
      .run()
  }
  await db
    .prepare('INSERT INTO ventures (id,organization_id,slug,name,is_demo,created_at) VALUES (?,?,?,?,1,?)')
    .bind(ids.ventureA, orgId, 'demo-alpha', 'Demo Venture Alpha', ts())
    .run()
  await db
    .prepare('INSERT INTO ventures (id,organization_id,slug,name,is_demo,created_at) VALUES (?,?,?,?,1,?)')
    .bind(ids.ventureB, orgId, 'demo-beta', 'Demo Venture Beta', ts())
    .run()
  return { orgId, otherOrgId, ...ids }
}
