# Implementation Status (evidence-based)

"Implemented" = code + passing tests in this repository. Nothing is deployed to Cloudflare as of this commit.

| Milestone | Status | Evidence |
|---|---|---|
| M0-M8 | implemented, tested | `src/*`, `migrations/0001-0006`, tests `m1`-`m8` |
| M9-A Identity (Cloudflare Access JWT, founder allowlist, fail-closed config) | implemented, tested | `src/identity/*`, `src/config.ts`, `test/m9-identity.test.ts` |
| M9-B Distributed D1 rate limiter | implemented, tested | `src/lib/rate-limit.ts`, `migrations/0008`, `test/m9-ratelimit.test.ts` |
| M9-C Audit anchor + IntegrityGuard | implemented, tested (mock + GitHub provider unit tests; no live GitHub call) | `src/audit-anchor/*`, `migrations/0009`, `test/m9-anchor.test.ts` |
| M9-D1 Atomic D1 batch writes | implemented, tested | `src/domain/atomic.ts`, `migrations/0010`, `test/m9-atomic.test.ts` |
| M9-D2 Grant/revoke, assign/unassign, mock run start, approval + resume (API + UI) | implemented, tested | `src/domain/flows.ts`, `src/api/app.ts`, `web/src/flows.ts`, `test/m9-routes.test.ts` (24 tests), `scripts/browser-smoke.mjs` |
| M9-D3 Data-contract reconciliation | done | `docs/data/DOMAIN-DATA-CONTRACTS.md` (13-item discrepancy register) |
| M9-E Architecture/config/runbook | documented; production config guarded by test | ADR-0002, `wrangler.production.jsonc`, `DEPLOYMENT-RUNBOOK.md`, `test/m9-deploy-config.test.ts` |
| Production deployment | **BLOCKED** | see `PRODUCTION-READINESS-CHECKLIST.md` |

Local quality gates at this commit: `npm run check` (Biome, tsc x2, vitest, vite build) and `npm audit` (0 vulnerabilities).
Browser smoke (local Worker + Playwright/Chromium): 14/14 steps covering the 12 required scenarios passed.
