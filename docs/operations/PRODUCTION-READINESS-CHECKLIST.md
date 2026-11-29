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
| D1 database for ORVETHEN | **BLOCKED (owner decision)** | re-verified 2026-11-29: `wrangler d1 create` refused ("maximum number of D1 databases"), 10/10. Least-risk candidate: `test-permission-check-invalid` (f00cd774…, 12 KB, no user tables, created 2026-11-26, not bound to any Worker or Pages project in the account). Not deleted: requires explicit founder approval |
| Cloudflare Access application for `orvethen.biz.id` | **CONFIGURED (deny-all)** | created 2026-11-29, app id `1e3f9578-651c-4e65-9405-cb92b9859b00`, team `purple-rice-17ec.cloudflareaccess.com` (JWKS reachable, 2 RS256 keys), IdP = Cloudflare one-time PIN, session 24h. **Zero allow policies** => nobody can pass until founder emails are added. AUD tag is read from the API when setting the `ACCESS_AUD` secret |
| Founder allowlist (`FOUNDER_EMAILS`) | **BLOCKED (input)** | not invented. The account owner email is a candidate but must be confirmed by the founder |
| Audit anchor | **BLOCKED (input)** | needs anchor repo + token + signing key, or founder-written risk acceptance literal |
| Production secrets | BLOCKED | depend on the three items above |
| Live domain/HTTPS/health verification | NOT DONE | nothing deployed |
| Promotion to `main` | NOT DONE | gated on deployment verification |
