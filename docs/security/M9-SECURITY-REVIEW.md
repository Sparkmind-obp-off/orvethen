# M9 Security Review (18 areas)

Scope: repository at the commit containing this file. Evidence = automated tests (`test/`), the local browser smoke
(`scripts/browser-smoke.mjs`) and read-only Cloudflare inspection. Nothing is deployed, so no production behaviour is claimed.

| # | Area | Result | Evidence |
|---|---|---|---|
| 1 | Authentication bypass | Pass | all `/api/v1/*` need a verified session (local) or Access JWT (prod); smoke 02 (401 unauthenticated) |
| 2 | Authorization bypass | Pass | DB-authoritative `resolveCtx` + `authorizeVenture` on every route; `m9-routes` |
| 3 | Cross-venture leakage | Pass | member without grant gets 403 on both ventures and sees 0 ventures; grant/revoke flips access (smoke 04b-06) |
| 4 | Founder allowlist | Pass (unit) | `FOUNDER_EMAILS` required in prod (1-5 valid emails), enforced in Access provider; `m9-identity` |
| 5 | Access JWT validation | Pass (unit) | RS256 only, remote JWKS, required `sub/exp/iss/aud` |
| 6 | Issuer / audience | Pass | issuer `https://<team domain>`, audience = AUD tag, team domain format validated |
| 7 | exp / nbf | Pass | jose validates exp and nbf with bounded clock tolerance; tests with expired/not-yet-valid tokens |
| 8 | Rate limiting | Pass | D1 fixed-window; writes fail closed, reads fail open; `m9-ratelimit` |
| 9 | Audit-chain integrity | Pass | hash chain + append-only triggers; `/audit/verify` (smoke 11) |
| 10 | HMAC / signing key | Pass (unit) | key >= 32 chars, must differ from session secret; partial anchor config => 503 |
| 11 | D1 atomicity | Pass | single `batch` with `tx_guard` preconditions; `m9-atomic` |
| 12 | Approval enforcement | Pass | payload-hash bound, expiring, one-time; resume pre-flight; `m9-routes`, smoke 10 |
| 13 | Privilege escalation | Pass | grants validated against fixed permission list; body `ventureId` ignored; agent actors capped |
| 14 | Secret exposure | Pass | repo scan test; production config guarded by `m9-deploy-config`; secrets only via `wrangler secret put` |
| 15 | Unsafe external integrations | Pass | `LIVE_PROVIDERS_ALLOWED=false`; runs use server-side mock registry; client sends only a scenario id |
| 16 | Production error leakage | Pass | unexpected errors masked as `internal`; invalid config => opaque 503 logging names only |
| 17 | CORS and CSP | Pass | no CORS headers (same-origin only); CSP `default-src 'self'`, frame-ancestors none, CSRF header + Sec-Fetch-Site check |
| 18 | Dependency vulnerabilities | Pass | `npm audit`: 0 vulnerabilities |

## Explicit verifications requested
- **Production fails closed:** only the exact value `local` for `ORVETHEN_ENV` enables development; anything else is production and requires full Access config, otherwise 503.
- **DEV_AUTH impossible in production:** setting it in production yields 503; dev routes are additionally limited to loopback hosts and are absent when an identity provider is configured; the production wrangler file cannot carry vars (test).
- **Model cannot self-approve:** `decideApproval` requires a human founder; run approvals are raised under an `agent` actor and the resume requires a separately founder-approved, unexpired, run-bound approval.

## Residual risks and open items
1. Audit anchor is not operational: needs repo + token + signing key from the founder, or a written risk acceptance. Without either, production writes are locked by design. The audit chain is tamper-evident, not tamper-proof, until anchored.
2. Access JWT verification has been unit-tested against locally generated keys only; it has not been exercised against the real team domain.
3. Cloudflare Access protects `orvethen.biz.id` (app `1e3f9578-…`, founder-email-only policy). Verified live 2026-11-29: anonymous and forged-JWT requests are redirected to Access; a non-founder Access identity (service token) reaching the Worker gets 401.
4. D1 `orvethen-production` (fbee5e70-…) is dedicated to ORVETHEN; no other project shares it.
5. `/me/my-permissions` is a UI hint only; all mutations are re-authorized server-side.
6. Production verified at edge/config level; founder-session workflows require the founder's interactive one-time-PIN login, and writes are locked (item 1) until the anchor decision.
7. Release gate: `npm run preflight:prod` (read-only) must pass before `wrangler deploy`; it refuses a placeholder D1 id, a dirty tree, missing/partial secrets, `DEV_AUTH`/`ORVETHEN_ENV`, a missing Access app, or allow policies that are not explicit emails.
