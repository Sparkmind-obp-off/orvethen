import { execSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')
const walk = (dir: string, out: string[] = []): string[] => {
  for (const f of readdirSync(dir)) {
    if (['node_modules', 'dist', '.wrangler', '.git'].includes(f)) continue
    const p = join(dir, f)
    statSync(p).isDirectory() ? walk(p, out) : out.push(p)
  }
  return out
}
const tracked = () => execSync('git ls-files', { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)

describe('M8 repository hygiene', () => {
  it('commits no secret files and no real-looking credentials', () => {
    const files = tracked()
    expect(
      files.filter(
        (f) => /(^|\/)\.dev\.vars$|(^|\/)\.env($|\.)(?!example)|\.pem$|\.key$/.test(f) && !/example/.test(f),
      ),
    ).toEqual([])
    const bad =
      /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-(live|test|proj)-[A-Za-z0-9]{16,}|\bghp_[A-Za-z0-9]{30,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}/
    for (const f of files) {
      if (!/\.(ts|tsx|js|cjs|mjs|json|jsonc|md|sql|html|css|example)$/.test(f)) continue
      // test sources intentionally contain fake tokens to exercise the redactor
      if (f.startsWith('test/')) continue
      expect(readFileSync(join(root, f), 'utf8'), f).not.toMatch(bad)
    }
  })
  it('does not enable dev auth or embed a session secret in any committed config', () => {
    for (const f of ['wrangler.jsonc', 'ecosystem.config.cjs', 'package.json']) {
      const t = readFileSync(join(root, f), 'utf8')
      expect(t, f).not.toMatch(/DEV_AUTH|SESSION_SECRET/)
    }
    const ex = readFileSync(join(root, '.dev.vars.example'), 'utf8')
    expect(ex).toMatch(/replace-with-local-random/)
  })
  it('has no CI/CD workflow and no deployment script', () => {
    const files = tracked()
    expect(files.filter((f) => f.startsWith('.github/'))).toEqual([])
    const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts as Record<
      string,
      string
    >
    for (const [k, v] of Object.entries(scripts))
      expect(`${k}:${v}`).not.toMatch(
        /wrangler (pages )?deploy|wrangler publish|d1 migrations apply [^ ]+ (?!--local)(?!$)/,
      )
    for (const [k, v] of Object.entries(scripts))
      if (/migrations apply/.test(v)) expect(v, k).toMatch(/--local/)
  })
  it('wrangler config provisions nothing real (placeholder database id, no KV/R2/queues/DO)', () => {
    const t = readFileSync(join(root, 'wrangler.jsonc'), 'utf8')
    expect(t).toContain('00000000-0000-0000-0000-000000000000')
    expect(t).not.toMatch(/kv_namespaces|r2_buckets|queues|durable_objects|routes|zone_id|account_id/)
  })
  it('uses only free, open-source runtime dependencies', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    expect(Object.keys(pkg.dependencies).sort()).toEqual(['hono', 'jose', 'zod'])
    // jose (MIT, zero dependencies) is the only crypto-adjacent runtime dependency; it must stay pinned exactly.
    expect(pkg.dependencies.jose).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe('M8 migration safety', () => {
  const dir = join(root, 'migrations')
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  it('migrations are sequentially numbered and additive only', () => {
    expect(files.map((f) => f.slice(0, 4))).toEqual(files.map((_, i) => String(i + 1).padStart(4, '0')))
    for (const f of files) {
      const sql = readFileSync(join(dir, f), 'utf8').replace(/--.*$/gm, '')
      expect(sql, f).not.toMatch(
        /\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bDELETE\s+FROM\b|\bALTER\s+TABLE\s+\w+\s+(DROP|RENAME)\b|\bUPDATE\s+\w+\s+SET\b/i,
      )
    }
  })
  it('every table is tenant-scoped or reachable from a tenant-scoped parent', () => {
    const all = files.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')
    const tables = [...all.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\);/g)].map((m) => ({
      name: m[1]!,
      body: m[2]!,
    }))
    const ALLOWED_CHILD = new Set([
      'role_competencies',
      'candidate_competencies',
      'task_dependencies',
      'agent_steps',
      // Infrastructure only (M9): salted-hash bucket keys + counters, no tenant data. Verified in m9-ratelimit.
      'rate_limits',
      // Infrastructure only (M9): always-empty precondition guard for D1 batch(); verified in m9-atomic.
      'tx_guard',
    ])
    for (const t of tables) {
      if (ALLOWED_CHILD.has(t.name)) continue
      expect(t.body, t.name).toMatch(
        /organization_id|^\s*id TEXT PRIMARY KEY,\s*\n\s*name TEXT NOT NULL,\s*\n\s*status/,
      )
    }
    expect(tables.length).toBeGreaterThan(20)
  })
})

describe('M8 web client safety', () => {
  const src = walk(join(root, 'web', 'src'))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => [f, readFileSync(f, 'utf8')] as const)
  it('never injects HTML or evaluates strings', () => {
    for (const [f, t] of src)
      expect(t, f).not.toMatch(
        /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(|dangerouslySetInnerHTML/,
      )
  })
  it('never stores credentials in web storage and never calls third-party origins', () => {
    for (const [f, t] of src) {
      expect(t, f).not.toMatch(/localStorage|document\.cookie/)
      expect(t, f).not.toMatch(/https?:\/\//)
    }
  })
  it('index.html loads only same-origin assets with no inline script', () => {
    const html = readFileSync(join(root, 'web', 'index.html'), 'utf8')
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/)
    expect(html).not.toMatch(/(src|href)="https?:\/\//)
  })
})
