export type ErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'validation_failed'
  | 'conflict'
  | 'policy_denied'
  | 'approval_required'
  | 'approval_invalid'
  | 'kill_switch_active'
  | 'invalid_transition'
  | 'budget_exceeded'
  | 'rate_limited'
  | 'unavailable'
  | 'integrity_lock'
  | 'internal'

const STATUS: Record<ErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  validation_failed: 400,
  conflict: 409,
  policy_denied: 403,
  approval_required: 409,
  approval_invalid: 409,
  kill_switch_active: 423,
  invalid_transition: 409,
  budget_exceeded: 402,
  rate_limited: 429,
  unavailable: 503,
  integrity_lock: 423,
  internal: 500,
}

export class AppError extends Error {
  readonly code: ErrorCode
  readonly status: number
  readonly retryable: boolean
  readonly details?: unknown
  constructor(code: ErrorCode, message: string, opts: { retryable?: boolean; details?: unknown } = {}) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.status = STATUS[code]
    this.retryable = opts.retryable ?? false
    this.details = opts.details
  }
}
