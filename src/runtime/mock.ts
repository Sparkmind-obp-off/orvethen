import { ProviderError, type ModelProvider, type ModelRequest, type ModelResponse } from './contracts'

export type MockStep =
  | string
  | ModelResponse
  | ((req: ModelRequest, call: number) => string | ModelResponse | Promise<string | ModelResponse>)
  | Error

/**
 * Deterministic scripted provider for tests and the demo. Makes no network calls and reports zero cost.
 * Each invoke consumes the next scripted step; running past the script is a retryable-free failure.
 */
export class MockProvider implements ModelProvider {
  readonly kind = 'mock' as const
  calls = 0
  readonly requests: ModelRequest[] = []
  constructor(
    readonly id: string,
    private readonly script: MockStep[],
    private readonly tokensPerCall = { inputTokens: 50, outputTokens: 50 },
  ) {}

  async invoke(req: ModelRequest, signal: AbortSignal): Promise<ModelResponse> {
    if (signal.aborted) throw new ProviderError('aborted', false)
    this.requests.push(req)
    const call = this.calls++
    const step = this.script[call]
    if (step === undefined) throw new ProviderError('mock_script_exhausted', false)
    if (step instanceof Error) throw step
    const v = typeof step === 'function' ? await step(req, call) : step
    if (typeof v === 'string') return { text: v, usage: { ...this.tokensPerCall }, costUnits: 0 }
    return { costUnits: 0, ...v }
  }
}

/** A provider that never answers, to exercise timeouts and cancellation. Honors abort. */
export const hangingProvider = (id = 'mock-hang'): ModelProvider => ({
  id,
  kind: 'mock',
  invoke: (_req, signal) =>
    new Promise((_res, rej) => {
      signal.addEventListener('abort', () => rej(new ProviderError('aborted', false)))
    }),
})
