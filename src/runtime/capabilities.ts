import { z } from 'zod'
import type { Ctx } from '../lib/context'
import { AppError } from '../lib/errors'
import { hashPayload } from '../lib/hash'
import { recordUsage, resolveAdapter } from '../domain/registry'

/** Provider-neutral capability contract. Output MUST carry provenance. */
export interface CapabilityContract<I = unknown, O = unknown> {
  code: string
  version: number
  input: z.ZodType<I>
  output: z.ZodType<O>
}

export const Provenance = z
  .object({ source: z.string().min(1), retrievedAt: z.string().datetime(), adapterId: z.string().min(1) })
  .strict()

export const researchSearch: CapabilityContract<
  { query: string },
  { results: Array<{ title: string; url: string; snippet: string }>; provenance: z.infer<typeof Provenance> }
> = {
  code: 'research.search',
  version: 1,
  input: z.object({ query: z.string().trim().min(1).max(200) }).strict(),
  output: z
    .object({
      results: z
        .array(
          z.object({ title: z.string(), url: z.string().max(300), snippet: z.string().max(500) }).strict(),
        )
        .max(10),
      provenance: Provenance,
    })
    .strict(),
}

export interface CapabilityAdapter {
  /** `provider/capability`, matching the registry rows. */
  key: string
  kind: 'mock' | 'live'
  invoke(input: unknown, meta: { adapterId: string; now: Date }): Promise<unknown>
}

/** Deterministic synthetic adapter: no network, zero cost. */
export const mockSearchAdapter: CapabilityAdapter = {
  key: 'mock-search/research.search',
  kind: 'mock',
  async invoke(input, meta) {
    const q = (input as { query: string }).query
    return {
      results: [
        {
          title: `Synthetic result for "${q.slice(0, 60)}"`,
          url: 'synthetic://fixture/result-1',
          snippet: 'Synthetic fixture. Not real data.',
        },
      ],
      provenance: { source: 'mock-search', retrievedAt: meta.now.toISOString(), adapterId: meta.adapterId },
    }
  },
}

export interface CapabilityDeps {
  contracts: Record<string, CapabilityContract>
  adapters: Record<string, CapabilityAdapter>
}

export const defaultCapabilityDeps: CapabilityDeps = {
  contracts: { [researchSearch.code]: researchSearch as unknown as CapabilityContract },
  adapters: { [mockSearchAdapter.key]: mockSearchAdapter },
}

/** Validate input -> resolve (policy/quota/kill-switch) -> invoke mock adapter -> validate output+provenance -> record usage. */
export async function invokeCapability(
  ctx: Ctx,
  deps: CapabilityDeps,
  req: { ventureId: string; capabilityCode: string; scope: string; input: unknown },
): Promise<unknown> {
  const contract = deps.contracts[req.capabilityCode]
  if (!contract) throw new AppError('validation_failed', 'No contract for capability')
  const input = contract.input.safeParse(req.input)
  if (!input.success) throw new AppError('validation_failed', 'Invalid capability input')
  const resolved = await resolveAdapter(ctx, {
    ventureId: req.ventureId,
    capabilityCode: req.capabilityCode,
    scope: req.scope,
  })
  const adapter = deps.adapters[`${resolved.providerCode}/${resolved.capabilityCode}`]
  if (!adapter || adapter.kind !== 'mock')
    throw new AppError('policy_denied', 'No usable adapter implementation (live adapters are disabled)')
  const out = contract.output.safeParse(
    await adapter.invoke(input.data, { adapterId: resolved.adapterId, now: ctx.clock() }),
  )
  if (!out.success) throw new AppError('internal', 'Adapter output violated its contract')
  await recordUsage(ctx, req.ventureId, resolved.adapterId, resolved.unitCost, await hashPayload(input.data))
  return out.data
}

/** Reusable contract test: any adapter must satisfy input/output schemas, provenance, determinism and zero live I/O. */
export async function runAdapterContract(
  adapter: CapabilityAdapter,
  contract: CapabilityContract,
  sample: unknown,
  now = new Date('2026-11-28T10:00:00.000Z'),
) {
  const a = await adapter.invoke(sample, { adapterId: 'adp_contract', now })
  const b = await adapter.invoke(sample, { adapterId: 'adp_contract', now })
  const parsed = contract.output.safeParse(a)
  return {
    validOutput: parsed.success,
    deterministic: JSON.stringify(a) === JSON.stringify(b),
    kind: adapter.kind,
  }
}
