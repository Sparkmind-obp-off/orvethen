# M8 Security Review and Founder Acceptance Report

Scope: code in this repository at the commit that contains this file. Local-only; nothing deployed.

## Verdict: CONDITIONAL
- GO for local, synthetic-data evaluation by the founder.
- NO-GO for any public or production exposure until the blocking gaps below are closed.

## Critical controls and evidence
| Control | Evidence (tests are in `test/`) | Result |
|---|---|---|
| Tenant isolation (same-venture allow, cross-venture deny, missing context, revoked/expired grant, IDOR, escalation, cross-org) | `m1-tenancy`, `m3-tasks`, `m6-api` | Pass |
| Deterministic policy, A0-A4 ceilings, unknown = high risk, A4 never agent-executable | `m2-policy` | Pass |
| Approval bound to payload hash, expiry, replay, scope mismatch, self-approval blocked | `m2-policy`, `m3-tasks`, `m5-runtime` | Pass |
| Global and per-venture kill switches (also capability/provider) | `m2`, `m3`, `m5`, `m7`, `m6-api` | Pass |
| Append-only, hash-chained audit; stores hashes only; survives backup/restore | `m1`, `m2`, `m8`; manual restore check (26 events, chain intact, trigger intact) | Pass |
| Task state machine, idempotency, leases, retries, reconciliation, separation of duties | `m3-tasks` | Pass |
| Workforce gates: competency, permissions, capacity, role combination, retire/reuse | `m4-workforce` | Pass |
| Bounded runtime: injection, malformed output, denied tool, timeout, budgets, cancel, resume | `m5-runtime` | Pass (mock providers only) |
| Provider registry disabled by default, Rp0 and live-provider guards, secret-name-only config | `m7-registry` | Pass |
| API hardening: signed sessions, DB-authoritative roles, CSRF, CSP, body limits, safe errors, rate limits | `m6-api` | Pass |
| Repo hygiene: no secrets, no CI/CD, no deploy script, additive migrations, tenant-scoped tables, no HTML injection in client | `m8-security` | Pass |
| Dependencies | `npm audit`: 0 vulnerabilities (runtime and dev) after upgrading vite, vitest, wrangler | Pass |

## Issues found and fixed during review
1. Agent actions inherited no scope and failed closed; added a narrow, per-instance, venture-bound agent identity (never the supervising human's rights).
2. Timeout race let a provider abort mask the timeout reason; reordered.
3. Authenticated reads were unbounded, so denied reads could flood the audit ledger; reads are now rate limited (regression test).
4. Suspended organizations could still authenticate; session resolution now requires an active organization.
5. Mobile layout and non-dismissible toasts found by browser testing; fixed.
6. 13 dev-dependency advisories (2 critical) cleared by upgrading toolchain.

## Known gaps (not fixed, accurately disclosed)
BLOCKING for production:
- No production identity provider. Only a synthetic dev login exists; it is refused unless `DEV_AUTH=1` and the host is loopback. Planned: Cloudflare Access JWT behind the identity interface.
- Rate limiter is per-isolate memory, not a distributed guarantee.
- Audit chain is tamper-evident, not tamper-proof: a database owner who rewrites the whole chain cannot be detected without an external anchor of the head hash.

Non-blocking, should be scheduled:
- Multi-statement writes (for example role plus competencies) are not wrapped in a single transaction; `Db.batch` exists but is unused there.
- `verifyAuditChain` reads the whole chain; needs paging at scale.
- Approval consumption is atomic, but the external side effect cannot be atomic with it; tools with side effects go to `needs_reconciliation` on failure instead of retrying.
- UI does not yet expose: starting agent runs, resuming a run with an approval, granting access, workforce assignment. These work through the domain layer and tests only.
- Docs `DOMAIN-DATA-CONTRACTS.md` route list is wider than what is implemented (no `/usage`, `/providers`, roles write routes).
- No R2 artifacts, Queues, Workflows or Durable Objects were needed or used.
- Backup restore was verified locally with a D1 export only; Time Travel and production restore are untested.

## What was not done (by instruction)
No deployment, no Cloudflare resource, DNS, secret or production data change, no live provider or model call, no paid usage, no CI/CD.
