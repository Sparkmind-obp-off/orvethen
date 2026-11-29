# Production Readiness Checklist (honest state)

| Gate | State | Evidence / blocker |
|---|---|---|
| Builds, typecheck, lint, tests | PASS (local) | `npm run check` |
| Dependency audit | PASS | `npm audit`: 0 vulnerabilities |
| Auth fails closed; DEV_AUTH impossible in prod | PASS (tests) | `loadConfig`: only exact `local` enables dev; DEV_AUTH in prod => 503; dev routes also loopback-only |
| Model cannot self-approve | PASS (tests) | `decideApproval` requires human founder; run approvals raised under `agent` actor |
| Tenant isolation / grants | PASS (tests + browser) | `m1`, `m9-routes`, smoke steps 04-06 |
| Audit chain integrity + verify | PASS (tests + browser) | triggers, `/audit/verify`, smoke step 11 |
| Browser smoke, 12 scenarios | PASS (local) | `scripts/browser-smoke.mjs` 14/14 |
| Rollback documented | PASS | DEPLOYMENT-RUNBOOK section 5 |
| Cloudflare zone `orvethen.biz.id` | VERIFIED active, Free plan, 0 DNS records, no Workers routes | read-only API inspection |
| D1 database for ORVETHEN | **BLOCKED** | account already holds 10 D1 databases = Free-plan limit; founder must free a slot or choose a reuse strategy (no deletion without approval) |
| Cloudflare Access application for `orvethen.biz.id` | **BLOCKED (input)** | none exists; needs founder email(s) and confirmation of team domain `purple-rice-17ec.cloudflareaccess.com`. Token has Access write scope, so creation is possible once emails are provided |
| Founder allowlist (`FOUNDER_EMAILS`) | **BLOCKED (input)** | not invented |
| Audit anchor | **BLOCKED (input)** | needs anchor repo + token + signing key, or founder-written risk acceptance literal |
| Production secrets | BLOCKED | depend on the three items above |
| Live domain/HTTPS/health verification | NOT DONE | nothing deployed |
| Promotion to `main` | NOT DONE | gated on deployment verification |
