import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { Db, Stmt } from '../src/lib/db'

const req = createRequire(import.meta.url)
const { DatabaseSync } = req('node:sqlite') as typeof import('node:sqlite')

/** node:sqlite adapter exposing the D1-shaped Db interface, with real migrations applied. */
export function createTestDb(): Db {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  const dir = join(import.meta.dirname, '..', 'migrations')
  for (const f of readdirSync(dir)
    .filter((x) => x.endsWith('.sql'))
    .sort()) {
    sqlite.exec(readFileSync(join(dir, f), 'utf8'))
  }
  const mk = (sql: string, params: unknown[] = []): Stmt => ({
    bind: (...v) => mk(sql, v),
    first: async <T>() => (sqlite.prepare(sql).get(...(params as never[])) as T | undefined) ?? null,
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...(params as never[])) as T[] }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...(params as never[])).changes) } }),
  })
  return {
    prepare: (sql) => mk(sql),
    batch: async (stmts) => {
      sqlite.exec('BEGIN')
      try {
        const out = []
        for (const s of stmts) out.push(await s.run())
        sqlite.exec('COMMIT')
        return out
      } catch (e) {
        sqlite.exec('ROLLBACK')
        throw e
      }
    },
  }
}
