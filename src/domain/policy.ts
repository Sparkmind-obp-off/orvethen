/**
 * Deterministic policy decision point. PURE: no I/O, no model calls.
 * Order: validation -> kill switches -> A4 -> authority ceiling -> cost -> approval requirement -> allow.
 */
export const LEVELS = ['A0', 'A1', 'A2', 'A3', 'A4'] as const
export type Level = (typeof LEVELS)[number]
export type Risk = 'low' | 'medium' | 'high' | 'unknown'
export type Decision = 'allow' | 'deny' | 'approval_required'

export const levelRank = (l: Level) => LEVELS.indexOf(l)
export const maxLevel = (a: Level, b: Level): Level => (levelRank(a) >= levelRank(b) ? a : b)
const RISK_RANK: Record<Risk, number> = { low: 0, medium: 1, high: 2, unknown: 3 }
const maxRisk = (a: Risk, b: Risk): Risk => (RISK_RANK[a] >= RISK_RANK[b] ? a : b)

export interface ActionSpec {
  level: Level
  risk: Risk
  /** Action consumes money/credits and therefore must declare an estimated cost. */
  spends?: boolean
  /** Founder-reserved: even with delegation it is only allowed to the human founder or via exact delegation. */
  reserved?: boolean
}

/** Known action catalog. Anything not listed is UNKNOWN => treated as high risk, level A3. */
export const ACTION_CATALOG: Record<string, ActionSpec> = {
  'observe.read': { level: 'A0', risk: 'low' },
  'draft.create': { level: 'A1', risk: 'low' },
  'internal.update': { level: 'A2', risk: 'medium' },
  'internal.notify': { level: 'A2', risk: 'medium' },
  'task.transition': { level: 'A2', risk: 'medium' },
  'money.move': { level: 'A3', risk: 'high', spends: true, reserved: true },
  'purchase.make': { level: 'A3', risk: 'high', spends: true, reserved: true },
  'publish.public': { level: 'A3', risk: 'high', reserved: true },
  'customer.communicate': { level: 'A3', risk: 'high', reserved: true },
  'commitment.external': { level: 'A3', risk: 'high', reserved: true },
  'legal.accept': { level: 'A3', risk: 'high', reserved: true },
  'access.grant_privileged': { level: 'A3', risk: 'high', reserved: true },
  'deploy.production': { level: 'A3', risk: 'high', reserved: true },
  'data.production_change': { level: 'A3', risk: 'high', reserved: true },
  'schema.production_change': { level: 'A3', risk: 'high', reserved: true },
  'destructive.delete': { level: 'A3', risk: 'high', reserved: true },
  'provider.enable': { level: 'A3', risk: 'high', reserved: true },
  'policy.change': { level: 'A4', risk: 'high', reserved: true },
  'ownership.change': { level: 'A4', risk: 'high', reserved: true },
  'control.pause': { level: 'A0', risk: 'low' },
}

export interface PolicyInput {
  actionType: string
  /** Callers may only RAISE the catalog level/risk, never lower it. */
  requestedLevel?: Level
  requestedRisk?: Risk
  actor: { type: 'human' | 'system' | 'agent'; isFounder: boolean; ceiling: Level }
  halted: { global: boolean; venture: boolean }
  ventureStatus: 'active' | 'paused' | 'archived'
  estimatedCostUnits: number | null
  costCeilingUnits?: number | null
}

export interface PolicyDecision {
  decision: Decision
  code: string
  reasons: string[]
  level: Level
  risk: Risk
  known: boolean
}

export function evaluatePolicy(i: PolicyInput): PolicyDecision {
  const spec = ACTION_CATALOG[i.actionType]
  const known = !!spec
  const level = maxLevel(spec?.level ?? 'A3', i.requestedLevel ?? 'A0')
  const risk = maxRisk(spec?.risk ?? 'unknown', i.requestedRisk ?? 'low')
  const deny = (code: string, reason: string): PolicyDecision => ({
    decision: 'deny',
    code,
    reasons: [reason],
    level,
    risk,
    known,
  })

  if (!/^[a-z][a-z0-9_.]{1,63}$/.test(i.actionType)) return deny('invalid_action', 'Malformed action type')

  // 1. Kill switches: fail closed. Only the explicit control action by the founder may pass.
  const isControl = i.actionType === 'control.pause' && i.actor.isFounder
  if (!isControl) {
    if (i.halted.global) return deny('kill_switch_global', 'Global pause is active')
    if (i.halted.venture) return deny('kill_switch_venture', 'Venture pause is active')
    if (i.ventureStatus !== 'active') return deny('venture_inactive', `Venture is ${i.ventureStatus}`)
  }

  // 2. A4: founder-only or prohibited. Agents and systems can never execute.
  if (level === 'A4') {
    if (i.actor.isFounder && i.actor.type === 'human') {
      return {
        decision: 'allow',
        code: 'founder_authority',
        reasons: ['A4 action by human founder'],
        level,
        risk,
        known,
      }
    }
    return deny('a4_founder_only', 'A4 actions are founder-only')
  }

  // 3. Authority ceiling (role/task/venture ceiling supplied by the caller from persisted contracts).
  if (!i.actor.isFounder && levelRank(level) > levelRank(i.actor.ceiling)) {
    return deny('exceeds_authority_ceiling', `Action level ${level} exceeds actor ceiling ${i.actor.ceiling}`)
  }

  // 4. Cost controls.
  if (
    spec?.spends &&
    (i.estimatedCostUnits === null || !Number.isInteger(i.estimatedCostUnits) || i.estimatedCostUnits < 0)
  ) {
    return deny('cost_required', 'Spending action requires a non-negative integer cost estimate')
  }
  if (i.costCeilingUnits != null && (i.estimatedCostUnits ?? 0) > i.costCeilingUnits) {
    return deny('budget_exceeded', 'Estimated cost exceeds ceiling')
  }

  // 5. Founder acting directly is itself the decision (still audited by the gate).
  if (i.actor.isFounder && i.actor.type === 'human') {
    return {
      decision: 'allow',
      code: 'founder_authority',
      reasons: ['Direct human founder action'],
      level,
      risk,
      known,
    }
  }

  // 6. Consequential or unassessed => explicit approval or exact delegation.
  const consequential =
    levelRank(level) >= levelRank('A3') || risk === 'high' || risk === 'unknown' || !known || spec?.reserved
  if (consequential) {
    return {
      decision: 'approval_required',
      code: 'approval_required',
      reasons: [known ? `High-impact action ${i.actionType}` : 'Unknown action treated as high risk'],
      level,
      risk,
      known,
    }
  }
  return {
    decision: 'allow',
    code: 'within_policy',
    reasons: [`${level} ${risk}-risk action within ceiling`],
    level,
    risk,
    known,
  }
}
