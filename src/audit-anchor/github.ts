import { parseCheckpoint } from './checkpoint'
import { AnchorMalformedError, type AnchorCheckpoint, type AuditAnchorProvider } from './types'

export interface GithubAnchorOptions {
  /** "owner/repo" of a SEPARATE private repository dedicated to anchors. Never the application repository. */
  repo: string
  /** Fine-grained token limited to that single repository with Contents: read & write only. Worker secret. */
  token: string
  branch?: string
  fetchImpl?: typeof fetch
}

const API = 'https://api.github.com'
const pad = (n: number) => String(n).padStart(12, '0')
const safeOrg = (org: string) => (/^[\w-]{1,64}$/.test(org) ? org : null)

/**
 * Anchor destination = one JSON file per checkpoint, created (never updated) via the GitHub Contents API.
 * Creating a file without `sha` fails with 422 if it already exists, so a checkpoint for a given (org, seq)
 * cannot be silently replaced through this code path.
 *
 * Honest limit: this is a separate credential and repository boundary, not an immutable ledger. Whoever controls
 * the GitHub account/repository (or this token) can still rewrite it. See docs/security/M9.
 */
export function createGithubAnchor(opts: GithubAnchorOptions): AuditAnchorProvider {
  if (!/^[\w.-]+\/[\w.-]+$/.test(opts.repo)) throw new Error('invalid anchor repo')
  if (!opts.token) throw new Error('anchor token missing')
  const f = opts.fetchImpl ?? fetch
  const branch = opts.branch ?? 'main'
  const headers = {
    authorization: `Bearer ${opts.token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'orvethen-audit-anchor',
  }

  return {
    name: 'github',
    async publish(cp: AnchorCheckpoint) {
      const org = safeOrg(cp.org)
      if (!org) throw new Error('invalid org id')
      const body = JSON.stringify({
        message: `anchor ${org} seq ${cp.seq}`,
        content: btoa(JSON.stringify(cp)),
        branch,
      })
      const r = await f(`${API}/repos/${opts.repo}/contents/anchors/${org}/${pad(cp.seq)}.json`, {
        method: 'PUT',
        headers: { ...headers, 'content-type': 'application/json' },
        body,
      })
      if (!r.ok) throw new Error(`anchor publish failed: ${r.status}`)
    },

    async latest(orgId: string) {
      const org = safeOrg(orgId)
      if (!org) throw new Error('invalid org id')
      const list = await f(
        `${API}/repos/${opts.repo}/contents/anchors/${org}?ref=${encodeURIComponent(branch)}`,
        {
          headers,
        },
      )
      if (list.status === 404) return null // no anchors yet
      if (!list.ok) throw new Error(`anchor list failed: ${list.status}`)
      const items = (await list.json()) as unknown
      if (!Array.isArray(items)) throw new Error('anchor list malformed')
      const names = items
        .map((i) => (i && typeof i === 'object' ? (i as { name?: unknown }).name : null))
        .filter((n): n is string => typeof n === 'string' && /^\d{12}\.json$/.test(n))
        .sort()
      const last = names[names.length - 1]
      if (!last) return null
      const file = await f(
        `${API}/repos/${opts.repo}/contents/anchors/${org}/${last}?ref=${encodeURIComponent(branch)}`,
        {
          headers: { ...headers, accept: 'application/vnd.github.raw+json' },
        },
      )
      if (!file.ok) throw new Error(`anchor read failed: ${file.status}`)
      let parsed: unknown
      try {
        parsed = JSON.parse(await file.text())
      } catch {
        parsed = null
      }
      const cp = parseCheckpoint(parsed)
      // A present-but-unparseable newest checkpoint is evidence of tampering, not "no anchor".
      if (!cp) throw new AnchorMalformedError()
      return cp
    },
  }
}
