# ADR-0002: Production deployment architecture

Status: accepted (M9 Phase E). Supersedes the "no deployment" clause of ADR-0001 only for a founder-approved manual deploy.

## Decision
**Single Cloudflare Worker with Workers Static Assets + D1**, served only on the custom domain `orvethen.biz.id`,
protected by **Cloudflare Access** (founder allowlist) and re-verified inside the Worker (JWT issuer, audience, RS256,
exp/nbf, email allowlist, DB-authoritative role).

## Why not Pages or a hybrid
- The app is one Hono Worker (`src/worker.ts`) that serves the API *and* the static cockpit (`ASSETS`, `run_worker_first`).
  Pages Functions would need a `_worker.js`/`functions/` re-layout with no benefit.
- Cloudflare Pages `*.pages.dev` hostnames are separate hostnames that Access does not cover unless configured; a Worker with
  `workers_dev=false` and `preview_urls=false` has exactly one public hostname.
- A hybrid (Pages UI + Worker API) would add a second origin, CORS, and a second attack surface. Rejected.

## Resources (all Free plan, Rp0)
| Resource | Use | Note |
|---|---|---|
| Worker `orvethen` | API + assets | custom domain `orvethen.biz.id` (apex only; `www` not required) |
| D1 `orvethen-production` | relational state | account currently has 10 D1 databases = Free-plan cap of 10 (verified in Cloudflare D1 limits docs); a new one cannot be created without removing another database, which this project must not do |
| Access application | gate on `orvethen.biz.id` | team domain already exists on the account |
| NOT used | R2, Queues, KV, Durable Objects, Workflows, AI, Vectorize | no requirement; KV also unsupported by hosted deploy |

## Environments
- Local: `wrangler.jsonc` (placeholder D1 id, `ORVETHEN_ENV=local` and `DEV_AUTH=1` only in gitignored `.dev.vars`).
- Production: `wrangler.production.jsonc` (no vars, no secrets). `ORVETHEN_ENV` is never set in production; any value other
  than the exact string `local` is production, and `DEV_AUTH` set in production makes the Worker answer 503.
- `test/m9-deploy-config.test.ts` statically guards the production file.

## Consequences
- The D1 database cap is a real blocker for creating `orvethen-production` (see readiness checklist).
- Deploy is manual (`wrangler deploy --config wrangler.production.jsonc`); no CI/CD exists by design.
