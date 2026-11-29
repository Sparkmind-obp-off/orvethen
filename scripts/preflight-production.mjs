#!/usr/bin/env node
// Production deploy preflight (read-only). Exits non-zero unless every gate passes. Prints secret NAMES only, never
// values. Usage:
//   CLOUDFLARE_API_TOKEN=... node scripts/preflight-production.mjs [--secrets-file /path/outside/repo.json]
// Run it immediately before `wrangler deploy --config wrangler.production.jsonc` (DEPLOYMENT-RUNBOOK section 2).
import { execSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = join(import.meta.dirname, '..')
const HOST = 'orvethen.biz.id'
const API = 'https://api.cloudflare.com/client/v4'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const REQUIRED = ['SESSION_SECRET', 'ACCESS_TEAM_DOMAIN', 'ACCESS_AUD', 'FOUNDER_EMAILS']
const ANCHOR = ['ANCHOR_REPO', 'ANCHOR_TOKEN', 'ANCHOR_SIGNING_KEY']
const FORBIDDEN = ['DEV_AUTH', 'ORVETHEN_ENV']

const results = []
const gate = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`)
}

// 1. Static config: real D1 id, Access-only hostname.
const raw = readFileSync(join(root, 'wrangler.production.jsonc'), 'utf8')
const cfg = JSON.parse(
  raw
    .split('\n')
    .map((l) => l.replace(/^\s*\/\/.*$/, ''))
    .join('\n'),
)
const dbId = cfg.d1_databases?.[0]?.database_id ?? ''
gate(
  'wrangler.production.jsonc has a real D1 database_id',
  UUID_RE.test(dbId),
  UUID_RE.test(dbId) ? '' : dbId,
)
gate(
  'no workers.dev / preview URLs; apex custom domain only',
  cfg.workers_dev === false &&
    cfg.preview_urls === false &&
    JSON.stringify(cfg.routes) === JSON.stringify([{ pattern: HOST, custom_domain: true }]),
)

// 2. Git: clean tree, release commit recorded.
let sha = ''
try {
  const dirty = execSync('git status --porcelain', { cwd: root }).toString().trim()
  sha = execSync('git rev-parse HEAD', { cwd: root }).toString().trim()
  gate('git working tree clean', dirty === '', dirty ? 'uncommitted changes' : `HEAD ${sha}`)
} catch {
  gate('git working tree clean', false, 'git unavailable')
}

// 3. Secrets file (optional; used with `wrangler deploy --secrets-file`). Must live outside the repo.
const sfIdx = process.argv.indexOf('--secrets-file')
if (sfIdx > 0) {
  const p = resolve(process.argv[sfIdx + 1] ?? '')
  const outside = !p.startsWith(resolve(root) + '/')
  gate('secrets file is outside the repository', outside)
  let s = {}
  try {
    s = JSON.parse(readFileSync(p, 'utf8'))
    const mode = statSync(p).mode & 0o077
    gate('secrets file not group/world readable', mode === 0, mode ? 'chmod 600 it' : '')
  } catch {
    gate('secrets file readable JSON', false)
  }
  const missing = REQUIRED.filter((k) => !s[k])
  gate(
    'required secrets present',
    missing.length === 0,
    missing.length ? `missing: ${missing.join(',')}` : '',
  )
  gate(
    'forbidden variables absent',
    FORBIDDEN.every((k) => !(k in s)),
  )
  const parts = ANCHOR.filter((k) => s[k]).length
  const accepted = s.ANCHOR_RISK_ACCEPTED === 'I_ACCEPT_UNANCHORED_AUDIT_RISK'
  // --allow-write-lock: deliberate deploy with neither anchor nor recorded acceptance. IntegrityGuard then reports
  // `unconfigured` and every consequential write answers 423 (read-only production). Never a silent default.
  const writeLock = parts === 0 && !accepted && process.argv.includes('--allow-write-lock')
  gate(
    'audit anchor configured, founder risk acceptance recorded, or write-lock mode chosen explicitly',
    parts === 3 || (parts === 0 && accepted) || writeLock,
    parts === 3
      ? 'anchor'
      : parts > 0
        ? 'PARTIAL anchor config'
        : accepted
          ? 'risk accepted by founder'
          : writeLock
            ? 'WRITE-LOCKED: consequential writes will return 423'
            : 'no anchor',
  )
  if (accepted && parts > 0) gate('risk acceptance not combined with an anchor', false)
  if (s.SESSION_SECRET && s.ANCHOR_SIGNING_KEY)
    gate('ANCHOR_SIGNING_KEY differs from SESSION_SECRET', s.SESSION_SECRET !== s.ANCHOR_SIGNING_KEY)
}

// 4. Live Cloudflare state (read-only).
const token = process.env.CLOUDFLARE_API_TOKEN
if (!token) {
  gate('CLOUDFLARE_API_TOKEN available', false)
} else {
  const cf = async (path) => {
    const r = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${token}` } })
    const j = await r.json().catch(() => ({}))
    if (!j.success) throw new Error(`${path}: ${r.status}`)
    return j.result
  }
  try {
    const [acct] = await cf('/accounts')
    const zones = await cf(`/zones?name=${HOST}`)
    gate('zone active', zones[0]?.status === 'active', zones[0]?.plan?.name ?? 'missing')
    if (UUID_RE.test(dbId)) {
      const db = await cf(`/accounts/${acct.id}/d1/database/${dbId}`).catch(() => null)
      gate(
        'D1 database exists and is the ORVETHEN database',
        db?.name === 'orvethen-production',
        db?.name ?? '',
      )
    }
    const org = await cf(`/accounts/${acct.id}/access/organizations`)
    const apps = (await cf(`/accounts/${acct.id}/access/apps`)).filter(
      (a) => a.domain === HOST || a.self_hosted_domains?.includes(HOST),
    )
    gate('exactly one Access application covers the apex host', apps.length === 1, `team ${org.auth_domain}`)
    if (apps.length === 1) {
      const pols = await cf(`/accounts/${acct.id}/access/apps/${apps[0].id}/policies`)
      const allow = pols.filter((p) => p.decision === 'allow')
      const emailOnly = allow.every((p) =>
        p.include.every((i) => Object.keys(i).length === 1 && Object.keys(i)[0] === 'email'),
      )
      gate('Access allow policy exists and admits explicit emails only', allow.length > 0 && emailOnly)
      gate(
        'no bypass / non_identity policies',
        pols.every((p) => p.decision !== 'bypass' && p.decision !== 'non_identity'),
      )
    }
  } catch (e) {
    gate('Cloudflare API reachable', false, String(e.message))
  }
}

const failed = results.filter((r) => !r.ok).length
console.log(
  `SUMMARY ${results.length - failed}/${results.length} gates passed${sha ? ` @ ${sha.slice(0, 12)}` : ''}`,
)
process.exit(failed ? 1 : 0)
