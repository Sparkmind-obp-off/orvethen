import type { AnchorCheckpoint, AuditAnchorProvider } from './types'

/**
 * In-memory anchor used by tests and local development. It models an append-only destination
 * (publish never overwrites) and exposes switches to simulate outages and external tampering.
 */
export function createMockAnchor(): AuditAnchorProvider & {
  readonly store: Map<string, AnchorCheckpoint[]>
  failing: boolean
  publishCalls: number
} {
  const store = new Map<string, AnchorCheckpoint[]>()
  const self = {
    name: 'mock',
    store,
    failing: false,
    publishCalls: 0,
    async publish(cp: AnchorCheckpoint) {
      self.publishCalls++
      if (self.failing) throw new Error('anchor unavailable')
      const list = store.get(cp.org) ?? []
      if (list.some((x) => x.seq === cp.seq)) throw new Error('checkpoint exists')
      list.push(cp)
      store.set(cp.org, list)
    },
    async latest(org: string) {
      if (self.failing) throw new Error('anchor unavailable')
      const list = store.get(org) ?? []
      return list.length ? ([...list].sort((a, b) => b.seq - a.seq)[0] ?? null) : null
    },
  }
  return self
}
