# Production Readiness Checklist (honest state)

| Gate | State | Evidence / blocker |
|---|---|---|
| Builds, typecheck, lint, tests | PASS (local) | `npm run check` |
| Dependency audit | PASS | `npm audit`: 0 vulnerabilities |
| Auth fails closed; DEV_AUTH impossible in prod | PASS (tests) | `loadConfig`: only exact `local` enables dev; DEV_AUTH in prod => 503; dev routes also loopback-only |
| Model cannot self-approve | PASS (tests) | `decideApproval` requires human founder; run approvals raised under `agent` actor |
| Tenant isolation / grants | PASS (tests + browser) | `m1`, `m9-routes`, smoke steps 04-06 |
| Audit chain integrity + verify | PASS (tests + browser) | triggers, `/audit/verify`, smoke step 11 |
| Browser smoke, 12 scenarios | PASS (local, re-run 2026-11-29) | `npm run smoke:browser` 14/14 |
| Production preflight gate | IMPLEMENTED | `npm run preflight:prod` (read-only; fails on placeholder D1 id, dirty tree, missing/partial secrets, missing Access app or non-email allow policy) |
| Production bundle | PASS (dry-run) | `wrangler deploy --dry-run --config wrangler.production.jsonc`: bindings DB + ASSETS only |
| Rollback documented | PASS | DEPLOYMENT-RUNBOOK section 5 |
| Cloudflare zone `orvethen.biz.id` | VERIFIED 2026-11-29: active, Free plan, 0 DNS records, no Worker custom domain | read-only API inspection; all 25 account subscriptions are `free`, price 0 |
| D1 database for ORVETHEN | **DONE** | `orvethen-production` id `fbee5e70-1650-4c44-9f5e-596d4d326816` (created 2026-11-29 after the founder freed a slot). Migrations 0001-0010 applied remotely; ledger has 10 rows; 33 tables, 60 indexes, 5 triggers. Pre-migration time-travel bookmark `00000001-00000000-00005132-6a3954cbbe32e4e652e90aee34ec656e` |
| Cloudflare Access application for `orvethen.biz.id` | **DONE** | app id `1e3f9578-651c-4e65-9405-cb92b9859b00`, team `purple-rice-17ec.cloudflareaccess.com` (founder-confirmed), IdP one-time PIN, session 24h. Single policy `ORVETHEN Founder Only` = allow, include email `sparkmind.support@gmail.com`. No bypass / service-token policy |
| Founder allowlist (`FOUNDER_EMAILS`) | **DONE** | `sparkmind.support@gmail.com` (founder-confirmed 2026-11-29); Worker secret |
| Audit anchor | **OPEN (owner decision)** | Not configured and risk NOT accepted. Production runs in explicit write-lock mode: IntegrityGuard = `unconfigured`, every consequential write returns 423. Needs either a dedicated private anchor repo + fine-grained token (Contents RW on that repo only), or the founder's written risk acceptance |
| Production secrets | **DONE** | `SESSION_SECRET`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `FOUNDER_EMAILS` uploaded with `--secrets-file` (file outside repo, mode 600, shredded after deploy). `DEV_AUTH` / `ORVETHEN_ENV` not set |
| Live domain/HTTPS/health verification | **VERIFIED (edge + config)** | Worker `orvethen` on custom domain `orvethen.biz.id` (proxied AAAA 100:: auto-managed). TLS cert CN=orvethen.biz.id (Google Trust Services WE1, valid to 2027-02-27). Anonymous GET/POST on `/`, `/health`, `/api/*`, `/api/v1/dev/*` and a forged `cf-access-jwt-assertion` => 302 to Access login. workers.dev => 404. Temporary 1h service token (removed afterwards) reached the Worker: `/health` 200; `/` and `/api/v1/me` 401 (service tokens carry no founder email) => config valid, no `config_invalid`, in-Worker JWT check enforced |
| Founder interactive login | **PENDING (founder)** | needs the one-time PIN sent to the founder mailbox; cannot be completed by the agent. First login bootstraps the founder principal |
| Promotion to `main` | **DONE** | development fast-forwarded into `main`; `main` is the only release branch |
