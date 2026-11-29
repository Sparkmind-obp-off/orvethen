import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')
const raw = readFileSync(join(root, 'wrangler.production.jsonc'), 'utf8')
// Line comments only; the file must not contain URLs inside strings.
const stripped = raw
  .split('\n')
  .map((l) => l.replace(/^\s*\/\/.*$/, ''))
  .join('\n')
const cfg = JSON.parse(stripped)

describe('M9 production deployment config (static guard)', () => {
  it('serves only through the Access-protected custom domain', () => {
    expect(cfg.workers_dev).toBe(false)
    expect(cfg.preview_urls).toBe(false)
    expect(cfg.routes).toEqual([{ pattern: 'orvethen.biz.id', custom_domain: true }])
  })
  it('cannot enable development behaviour or carry secrets', () => {
    expect(cfg.vars).toBeUndefined()
    expect(stripped).not.toMatch(
      /DEV_AUTH|SESSION_SECRET|ORVETHEN_ENV|ANCHOR_|ACCESS_AUD|FOUNDER_EMAILS|\.dev\.vars/,
    )
    expect(stripped).not.toMatch(/-----BEGIN|Bearer |ghp_|cfut_|cfat_/)
  })
  it('provisions only D1 plus static assets (no KV/R2/Queues/DO/Workflows/AI/Vectorize)', () => {
    for (const k of [
      'kv_namespaces',
      'r2_buckets',
      'queues',
      'durable_objects',
      'workflows',
      'ai',
      'vectorize',
      'hyperdrive',
      'triggers',
      'services',
      'browser',
    ])
      expect(cfg[k], k).toBeUndefined()
    expect(cfg.d1_databases).toHaveLength(1)
    expect(cfg.d1_databases[0].binding).toBe('DB')
    expect(cfg.assets.run_worker_first).toBe(true)
  })
  it('keeps the local config and the production config in agreement on entry point and migrations', () => {
    const local = readFileSync(join(root, 'wrangler.jsonc'), 'utf8')
    expect(local).toContain('"main": "src/worker.ts"')
    expect(cfg.main).toBe('src/worker.ts')
    expect(cfg.d1_databases[0].migrations_dir).toBe('migrations')
  })
})
