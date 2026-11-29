import { resolveCtx } from '../lib/context'
import type { Clock, Db } from '../lib/db'
import { authorizeAction, requestApproval } from './approvals'
import { seedDemo, type DemoSeed } from './fixtures'
import { createRole, ensureDepartments } from './organization'
import { registerAdapter, registerCapability, registerProvider } from './registry'
import { createTask, dispatch, markReady } from './tasks'
import { grantVenturePermissions } from './ventures'
import { registerCandidate } from './workforce'

export interface DemoWorkspace extends DemoSeed {
  personas: Array<{ id: string; name: string; role: string }>
}

/**
 * SYNTHETIC demo workspace built exclusively through the real domain functions, so the audit chain,
 * approvals, grants and states are genuine persisted state (not hardcoded UI numbers). No real venture data.
 */
export async function seedDemoWorkspace(db: Db, clock: Clock): Promise<DemoWorkspace> {
  const s = await seedDemo(db, clock)
  const f = await resolveCtx(db, clock, s.founderId, 'req_seed')
  await ensureDepartments(f)
  await createRole(f, {
    code: 'market_researcher',
    title: 'Market Researcher',
    tier: 'professional',
    departmentCode: 'research',
    mandate: 'Understand market size and dynamics from approved sources',
    authorityCeiling: 'A1',
    permittedCapabilities: ['draft.create', 'observe.read'],
    permittedDataClasses: ['internal', 'confidential'],
    reviewerRoleCode: 'research_lead',
    kpis: ['Source quality', 'Uncertainty disclosure'],
    maxConcurrent: 2,
    competencies: [{ code: 'market_analysis', minimumLevel: 3 }],
  })
  await createRole(f, {
    code: 'research_lead',
    title: 'Head of Research',
    tier: 'management',
    departmentCode: 'research',
    mandate: 'Research quality, priorities and independent review',
    authorityCeiling: 'A1',
    permittedCapabilities: ['review.task', 'draft.create'],
    permittedDataClasses: ['internal', 'confidential'],
    competencies: [{ code: 'research_review', minimumLevel: 3 }],
  })
  await createRole(f, {
    code: 'ai_cfo',
    title: 'AI CFO',
    tier: 'executive',
    departmentCode: 'finance',
    mandate: 'Own financial planning and controls for the portfolio',
    authorityCeiling: 'A2',
    permittedCapabilities: ['internal.update'],
    permittedDataClasses: ['internal', 'confidential'],
    kpis: ['Forecast accuracy', 'Budget variance'],
  })
  await createRole(f, {
    code: 'comms_drafter',
    title: 'Comms Drafter',
    tier: 'professional',
    departmentCode: 'brand',
    mandate: 'Draft synthetic content and simulate publishing it behind an approval gate',
    authorityCeiling: 'A3',
    permittedCapabilities: ['draft.create', 'observe.read', 'publish.public'],
    permittedDataClasses: ['internal', 'confidential'],
    reviewerRoleCode: 'research_lead',
    maxConcurrent: 2,
  })
  await registerCandidate(f, {
    kind: 'agent',
    displayName: 'Comms Agent (demo)',
    maxLoad: 3,
  })
  await registerCandidate(f, {
    kind: 'agent',
    displayName: 'Analyst Agent (demo)',
    maxLoad: 3,
    competencies: [{ code: 'market_analysis', level: 4 }],
  })
  await registerCandidate(f, {
    kind: 'human',
    displayName: 'Research Lead (demo)',
    maxLoad: 3,
    competencies: [{ code: 'research_review', level: 4 }],
  })

  const venturePerms = [
    'venture:read',
    'task:read',
    'task:create',
    'task:execute',
    'approval:request',
    'workforce:read',
    'audit:read',
  ] as const
  await grantVenturePermissions(f, {
    principalId: s.execId,
    ventureId: s.ventureA,
    permissions: [...venturePerms],
  })
  await grantVenturePermissions(f, {
    principalId: s.auditorId,
    ventureId: s.ventureA,
    permissions: ['venture:read', 'task:read', 'audit:read'],
  })

  const e = await resolveCtx(db, clock, s.execId, 'req_seed')
  const key = (n: string) => `demo-seed-${n}-0001`
  await createTask(f, {
    ventureId: s.ventureA,
    title: 'Draft synthetic market brief',
    goal: 'Prepare a synthetic market brief outline',
    actionType: 'draft.create',
    payload: { topic: 'synthetic' },
    priority: 'high',
    idempotencyKey: key('draft'),
  })
  const ready = (
    await createTask(f, {
      ventureId: s.ventureA,
      title: 'Summarize synthetic notes',
      goal: 'Summarize internal synthetic notes',
      actionType: 'draft.create',
      payload: { topic: 'notes' },
      idempotencyKey: key('ready'),
    })
  ).task
  await markReady(f, ready.id)
  const queued = (
    await createTask(f, {
      ventureId: s.ventureA,
      title: 'Compile synthetic competitor table',
      goal: 'Compile a synthetic competitor comparison',
      actionType: 'draft.create',
      payload: { topic: 'competitors' },
      idempotencyKey: key('queued'),
    })
  ).task
  await markReady(f, queued.id)
  await dispatch(f, queued.id)
  const purchase = (
    await createTask(e, {
      ventureId: s.ventureA,
      title: 'Purchase synthetic tool license',
      goal: 'Buy a synthetic license (demo, no real purchase)',
      actionType: 'purchase.make',
      payload: { item: 'synthetic-license', amount: 5 },
      estimatedCostUnits: 5,
      idempotencyKey: key('purchase'),
    })
  ).task
  await markReady(e, purchase.id)
  await dispatch(e, purchase.id, { ceiling: 'A3' }) // trusted server-side ceiling; consequential => awaiting_approval
  await requestApproval(e, {
    ventureId: s.ventureA,
    actionType: 'purchase.make',
    targetType: 'task',
    targetId: purchase.id,
    payload: { item: 'synthetic-license', amount: 5 },
    rationale: 'Demo: approve a synthetic purchase (no money moves)',
    estimatedCostUnits: 5,
    actorCeiling: 'A3',
  })
  await createTask(f, {
    ventureId: s.ventureB,
    title: 'Outline synthetic onboarding plan',
    goal: 'Outline a synthetic onboarding plan',
    actionType: 'draft.create',
    payload: { topic: 'onboarding' },
    idempotencyKey: key('b-draft'),
  })

  // Registry is seeded but everything stays DISABLED, demonstrating default-deny.
  await registerCapability(f, {
    code: 'research.search',
    name: 'Research search',
    description: 'Synthetic search capability',
    riskClass: 'low',
    accessMode: 'read',
    dataClasses: ['internal', 'confidential'],
  })
  await registerProvider(f, { code: 'mock-search', name: 'Mock search (synthetic)', kind: 'mock' })
  await registerAdapter(f, {
    providerCode: 'mock-search',
    capabilityCode: 'research.search',
    scopes: ['research:read'],
    dataClasses: ['internal', 'confidential'],
    unitCost: 0,
  })

  return {
    ...s,
    personas: [
      { id: s.founderId, name: 'Demo Founder', role: 'founder' },
      { id: s.execId, name: 'Demo Executive', role: 'executive' },
      { id: s.auditorId, name: 'Demo Auditor', role: 'auditor' },
      { id: s.memberId, name: 'Demo Member (no grants)', role: 'member' },
    ],
  }
}
