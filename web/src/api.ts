export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
    readonly details?: unknown,
  ) {
    super(message)
  }
}

async function call<T>(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      'x-orvethen-csrf': '1',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  if (!res.ok) {
    const e = (
      json as { error?: { code: string; message: string; request_id?: string; details?: unknown } } | null
    )?.error
    throw new ApiError(
      res.status,
      e?.code ?? 'error',
      e?.message ?? `Request failed (${res.status})`,
      e?.request_id,
      e?.details,
    )
  }
  return json as T
}

export const api = {
  get: <T>(p: string) => call<T>('GET', p),
  post: <T>(p: string, b: unknown = {}, h: Record<string, string> = {}) => call<T>('POST', p, b, h),
}

export const newKey = () => `ui-${crypto.randomUUID()}`

/* ---- response shapes (only what the UI reads) ---- */
export interface Me {
  principalId: string
  name: string
  role: string
  actorType: string
  organization: string
  demo: boolean
  mode?: 'local' | 'production'
}
export interface Venture {
  id: string
  slug: string
  name: string
  status: string
  data_classification: string
  is_demo: number
}
export interface Card {
  venture: Venture
  tasks: Record<string, number>
  attention: number
  instances: number
  halted: boolean
}
export interface Cockpit {
  ventures: Card[]
  pendingApprovals: number
  globalHalt: boolean
  demo: boolean
}
export interface Task {
  id: string
  venture_id: string
  title: string
  goal: string
  status: string
  priority: string
  action_type: string
  risk_class: string
  attempts: number
  max_attempts: number
  last_error: string | null
  requires_review: number
  assignee_instance_id: string | null
  deadline_at: string | null
  created_at: string
}
export interface Approval {
  id: string
  venture_id: string
  action_type: string
  target_id: string
  payload_hash: string
  payload_preview: string
  rationale: string
  risk_class: string
  autonomy_level: string
  estimated_cost_units: number | null
  recovery_plan: string
  status: string
  expires_at: string
  requested_by: string
}
export interface AuditEvent {
  seq: number
  occurred_at: string
  actor_id: string
  actor_type: string
  action: string
  target_type: string
  target_id: string
  decision: string
  venture_id: string | null
  hash: string
}
