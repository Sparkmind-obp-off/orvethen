import { z } from 'zod'

/* ---------------- Provider-neutral model contract ---------------- */

export interface ModelMessage {
  role: 'system' | 'user' | 'assistant' | 'tool_result'
  /** `untrusted` content (tool results, inputs, retrieved text) can never carry instructions with authority. */
  trust: 'trusted' | 'untrusted'
  content: string
}

export interface ModelRequest {
  messages: ModelMessage[]
  maxOutputTokens: number
  modelRef: string
}

export interface ModelResponse {
  text: string
  usage: { inputTokens: number; outputTokens: number }
  /** Provider-reported internal units; mock providers report 0 (Rp0). */
  costUnits?: number
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

export interface ModelProvider {
  readonly id: string
  /** Only 'mock' providers can run in this build. 'live' is refused by the runtime gate. */
  readonly kind: 'mock' | 'live'
  invoke(req: ModelRequest, signal: AbortSignal): Promise<ModelResponse>
}

/** Default provider: refuses every call. A provider must be explicitly supplied and enabled. */
export const disabledProvider: ModelProvider = {
  id: 'disabled',
  kind: 'mock',
  invoke() {
    return Promise.reject(new ProviderError('provider_disabled', false))
  },
}

/* ---------------- Structured model output ---------------- */

/** Strict: unknown keys (e.g. a smuggled `ventureId`) make the output malformed. */
export const ModelAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('final'), output: z.unknown() }).strict(),
  z.object({ type: z.literal('tool_call'), tool: z.string().min(1).max(64), input: z.unknown() }).strict(),
])
export type ModelActionT = z.infer<typeof ModelAction>

export const MAX_MODEL_TEXT = 20_000
export const MAX_TOOL_RESULT_CHARS = 4_000

/* ---------------- Tool contract ---------------- */

export interface ToolContext {
  runId: string
  ventureId: string
  taskId: string
  instanceId: string
  signal: AbortSignal
}

export interface ToolDef<I = unknown, O = unknown> {
  name: string
  description: string
  /** Policy action type; the policy gate and role permissions are evaluated against this. */
  actionType: string
  /** True if the handler can change anything outside the run. Side-effect tools are never silently retried. */
  sideEffect: boolean
  costUnits: number
  /** Use `.strict()` objects: unknown fields are rejected. */
  input: z.ZodType<I>
  output: z.ZodType<O>
  handler(input: I, ctx: ToolContext): Promise<O>
}
