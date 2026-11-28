/** Minimal D1-compatible surface. Cloudflare D1 satisfies it at runtime; tests use a node:sqlite adapter. */
export interface Stmt {
  bind(...values: unknown[]): Stmt
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  run(): Promise<{ meta: { changes: number } }>
}
export interface Db {
  prepare(sql: string): Stmt
  /** Atomic: all statements commit together or none do. */
  batch(stmts: Stmt[]): Promise<Array<{ meta: { changes: number } }>>
}

export type Clock = () => Date
export const systemClock: Clock = () => new Date()
