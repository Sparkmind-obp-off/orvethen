# ORVETHEN — Production Readiness, GitHub Push & Cloudflare Deployment Master Prompt

**Execution target:** Genspark Code → Existing GitHub Project  
**Repository:** `Sparkmind-obp-off/orvethen`  
**Working branch:** `genspark/opc-development`  
**Known baseline commit:** `7e96112501c24df2bd7fbabc3d7dc9fa9ccd79c3`  
**Production domain:** `orvethen.biz.id`  
**Production domain:** `orvethen.biz.id` (owned by founder)  
**Deployment target:** Cloudflare Pages, Workers, or a Pages + Worker hybrid — decide from the inspected application and Rp0 constraints; none is mandatory by default  
**Optional preview/platform domains:** `*.pages.dev` and/or `*.workers.dev`, only when useful and safely configured  
**Production data:** D1 only if required by the selected architecture; preserve the existing database design and name if already provisioned  
**Budget:** Rp0 additional spend. Existing Genspark credits may be used only if the UI clearly shows the available balance and no purchase/top-up is required.  
**Authorization:** The founder explicitly authorizes this scoped ORVETHEN production-readiness work, pushing the reviewed result to the working GitHub branch, creating/configuring the necessary Cloudflare production resources on the founder's connected BYOK account, applying safe forward-only production D1 migrations, and deploying the application to `https://orvethen.biz.id` after all gates in this document pass.

---

# SYSTEM DIRECTIVE

Act as the accountable principal engineer, security engineer, Cloudflare platform engineer, QA lead and release manager for ORVETHEN OPC Agentic OS. Continue the actual application already in this repository. This is a continuation and production release task, not a greenfield rebuild and not another documentation-only exercise.

**Do not repeat M0–M8.** First verify the existing implementation and the exact current branch HEAD. Use the repository's current code, tests, migrations and security review as the source of truth. The known baseline is commit `7e96112501c24df2bd7fbabc3d7dc9fa9ccd79c3`; if the branch has advanced, use the actual remote HEAD and preserve all newer work.

The founder's current instruction supersedes the earlier default prohibition on production deployment, but only for this exact project, domain, Cloudflare account and release scope. Do not interpret it as permission to deploy unrelated ventures, expose credentials, spend money, enable paid services, or take unrelated external actions.

**Production means a protected, authenticated, founder-only first production release.** This initial deployment is not an invitation to expose the application publicly or enable general customer self-registration. Keep Cloudflare Access in front of the application and restrict it to the explicitly configured founder identity. Do not create a public unauthenticated app just to make the domain return HTTP 200.

# 1. IMMUTABLE PRODUCT IDENTITY

- Brand: **ORVETHEN**
- Product: **ORVETHEN OPC Agentic OS**
- Tagline: **The Operating Intelligence Behind Multiple Ventures.**
- Positioning: **Founder-governed operating intelligence for multi-venture companies.**

Keep the existing approved brand and product architecture. Do not rename the product, revive prior working names, or import unrelated venture identity/data.

# 2. REPOSITORY AND BRANCH CONTROL

1. Connect only to `Sparkmind-obp-off/orvethen`.
2. Check the actual remote branch `genspark/opc-development`, current HEAD, clean/dirty state, and compare it with `main`.
3. Verify the known baseline commit exists in branch history. Do not reset to it if newer work exists.
4. Keep all implementation commits on `genspark/opc-development`. Do not commit directly to `main`.
5. Never force-push, rewrite history, delete user work or create CI/CD/GitHub Actions.
6. Commit and push reviewed checkpoints. Verify the remote branch head SHA after every push.
7. Do not merge into `main` unless the founder separately asks.
8. Do not treat Genspark's sandbox state as a GitHub push. Verify GitHub remote state.

# 3. Rp0 AND BYOK POLICY

- Use the founder's existing Cloudflare account and credentials through the authorized BYOK/ Wrangler login in the Genspark Code environment.
- Never ask the founder to paste an API token, password, cookie, private key or secret into chat, a prompt, source code or a Git commit.
- Use `wrangler whoami` to verify the authenticated Cloudflare account before any Cloudflare mutation. Confirm it is the intended account and has the required permissions.
- Use Cloudflare Free capabilities only. No Workers Paid, D1 paid tier, paid add-ons, paid API, paid model, paid actor, prepaid credit, paid subscription, or billable fallback.
- Inspect the Cloudflare plan and current usage/quotas before provisioning. If a required feature, current usage, or expected workload would cause paid usage or require an upgrade, STOP and report the blocker. Do not upgrade or accept a charge.
- Do not buy another domain. The founder already owns `orvethen.biz.id`.
- Do not create or enable CI/CD.
- Do not make live third-party provider/model calls. Provider adapters remain disabled/mock-only for this release.
- If Genspark displays a non-zero credit estimate that requires purchasing/top-up, stop. Do not purchase credits.

# 4. CURRENT VERIFIED BASELINE AND KNOWN GAPS

The repository's current security review reports M0–M8 implementation and 188 passing tests, with a CONDITIONAL founder acceptance verdict. Verify these claims against the actual code and commands; do not assume they remain true.

Known blockers or incomplete work from the M8 report:
1. No production identity provider; only loopback-only synthetic dev auth exists.
2. Rate limiting is in-memory per isolate, not distributed.
3. Audit chain is hash-chained/tamper-evident but has no independent external head anchor.
4. Several multi-statement writes are not wrapped atomically.
5. UI does not expose granting access, workforce assignment, starting agent runs or resuming runs with approval.
6. `DOMAIN-DATA-CONTRACTS.md` lists routes that do not exist and does not match implementation.
7. Production D1/Worker configuration is not yet present; current Wrangler D1 ID is a local placeholder.

Verify each item in code. Close production blockers before deployment. Complete the non-blocking UX/documentation work in this same task if possible.

# 5. IMPLEMENTATION PHASE A — PRODUCTION IDENTITY

## A1. IdentityProvider boundary
Implement a small provider-neutral `IdentityProvider` interface. Keep principal resolution separate from session signing and role/venture authorization. Do not make Cloudflare Access claims the source of organization roles or venture permissions; those remain database-authoritative.

## A2. Cloudflare Access for founder-only production
For this initial single-founder production release, use Cloudflare Access as the upstream identity provider and place an Access application/policy in front of `orvethen.biz.id`.

- Require Access authentication for the application.
- Restrict the allow policy to the founder's explicitly confirmed email/identity. Do not guess the email from Git history or other projects.
- No self-registration, no public anonymous dashboard, no broad email-domain allow policy.
- Validate the signed `Cf-Access-Jwt-Assertion` header at the Worker/origin. Merely checking that the header exists is not authentication.
- Validate signature against Cloudflare Access JWKS; validate exact issuer, expected application AUD, expiry, not-before, subject and email/identity claims as appropriate.
- Handle key rotation by resolving the remote JWKS safely and caching according to the library's supported behavior.
- Fail closed if JWT, issuer, AUD, keyset, founder allowlist, or required environment configuration is absent/invalid.
- Bind external subject to a stable local principal. Re-read role, organization, membership and venture scope from D1 on each authenticated request; never trust role claims from the JWT.
- Keep local synthetic DEV_AUTH loopback-only and impossible to activate in production. Add explicit tests proving production rejects dev auth even if a malformed or accidental env flag is present.
- Keep health checks minimal and non-sensitive. If any health endpoint is public, it must reveal no configuration, account IDs, database information, secrets, or internal state.

Use Cloudflare's current documented JWT validation guidance and the repository's pinned Worker runtime. A lightweight maintained JOSE library such as `jose` may be added if compatible; pin it, inspect license/dependency impact, and test it. Do not hand-roll cryptographic signature verification.

## A3. Access application configuration
Create or configure the Access application only if the authenticated Cloudflare account has the required Access permissions and the founder identity value is explicitly known/configured. Record the application AUD and team issuer as Worker environment variables (non-secret values). Do not expose them in public responses.

If the Access team domain, founder email, or AUD cannot be determined from the connected account/configuration, stop before production exposure and give the founder the exact missing values and dashboard steps. Do not invent them.

# 6. IMPLEMENTATION PHASE B — DISTRIBUTED RATE LIMITING

Replace the in-memory per-isolate rate limiter with a reliable cross-isolate implementation.

- First inspect the existing D1 schema, Cloudflare free-tier constraints, and the exact workload.
- Prefer the existing D1 database with an atomic conditional upsert/fixed-window or token-bucket design if it can provide the required cross-isolate behavior within free quotas.
- Consider Durable Objects only if their current free usage and operational requirements are verified. Do not introduce a paid product.
- The limit must be keyed by a privacy-conscious principal/route or client identity, not raw secrets. Avoid storing full IP addresses unless necessary; hash or truncate where appropriate.
- Use atomic SQL/transaction semantics, bounded retention/cleanup and fail-closed behavior for protected write/consequential routes when the limiter cannot make a safe decision.
- Do not let health/static asset requests consume expensive D1 write quota unnecessarily.
- Add tests for concurrency, multiple simulated isolates, fixed-window boundaries, clock edges, cleanup, missing principal, storage failure, and fail-closed behavior.
- Document quotas and operational limitations. Do not claim global/perfect enforcement if the chosen mechanism cannot guarantee it.

# 7. IMPLEMENTATION PHASE C — AUDIT INDEPENDENT ANCHOR

The existing hash chain is tamper-evident but not tamper-proof against an administrator who can rewrite the entire D1 database. Do not mislabel it.

Implement a pluggable `AuditAnchorProvider` with a verifiable external checkpoint mechanism. Requirements:
- The anchor must be outside the production D1 database and use a separate credential/permission boundary.
- Store periodic checkpoint sequence, chain head hash, timestamp, organization/tenant scope and signature/provenance; never export private or sensitive event payloads.
- Verify the current D1 chain against the latest external anchor during startup/health verification or an explicit audit verification workflow.
- If the chain head is rewritten behind an anchor, detect and alert/fail closed for consequential operations.
- Use only a zero-cost/free option that does not require a paid plan or paid API calls. Evaluate a founder-controlled, separately permissioned GitHub private repository or another genuinely independent free append-only destination; do not silently assume immutability.
- Do not reuse the application repository token with broad write/admin privileges. If GitHub is selected, require a narrowly scoped token limited to the separate anchor repository and keep it as a Cloudflare Worker secret. Do not store the token in GitHub source, D1, logs or Genspark prompts.
- Do not automatically create a second repository or generate a credential if that requires unapproved account changes. If the external anchor target/token is missing, create and test the interface/mock and stop the production release gate until the founder configures the separate destination.
- Be precise: external anchoring improves tamper evidence against D1-only compromise; it does not make the whole system mathematically tamper-proof against every account owner/provider administrator.

# 8. IMPLEMENTATION PHASE D — ATOMIC WRITES AND UX COMPLETION

## D1. Atomic multi-statement writes
Review every multi-statement mutation, including role/competency updates, grants, workforce assignment and approval/task transitions. Use D1 `batch()` or an appropriate transaction-safe pattern. Ensure all statements use the same D1 database and preserve invariants. Add rollback/partial failure tests.

## D2. Complete the missing UI workflows
Implement real persisted, server-authorized flows for:
- Create/revoke/expire venture access grants.
- Assign/unassign workforce instances to tasks with competency, scope, capacity and role-combination validation.
- Start a bounded agent run.
- Resume a run only after the required approval is valid and bound to the exact payload hash.
- Display approval requirements, run status, audit evidence and safe errors.
- Include confirmation affordances for consequential actions; never make them execute by accidental click.
- Keep mock providers disabled and do not call external models/tools.
- Add empty/loading/error states, keyboard access, responsive layout and clear success/failure feedback.

## D3. Contract reconciliation
Update `docs/data/DOMAIN-DATA-CONTRACTS.md` to match the actual implemented routes and schemas. Do not implement speculative routes just to match outdated documentation. Clearly label future/planned endpoints separately.

# 9. IMPLEMENTATION PHASE E — DEPLOYMENT ARCHITECTURE DECISION (PAGES / WORKERS / HYBRID)

**Do not assume Workers is mandatory. Do not assume Pages is mandatory.** Inspect the actual source tree, build output, routes, runtime APIs, authentication middleware, D1 access patterns, static asset delivery and current Wrangler configuration before choosing.

Evaluate these three valid options and record a short Architecture Decision Record with evidence:

**Option A — Cloudflare Pages**
- Choose Pages when the product is primarily a frontend/static build and its server-side needs fit Pages Functions.
- Preserve the `*.pages.dev` project URL as a useful preview/default platform URL.
- Bind D1 to Pages Functions only if the application needs server-side persistence/API routes.
- Confirm the current framework/build output and Pages Functions compatibility before selecting.
- Attach `orvethen.biz.id` as a Pages custom domain only after verifying the zone and DNS state.

**Option B — Cloudflare Workers**
- Choose a Worker when the existing application is already a Worker application, or its routing/runtime/background requirements genuinely fit Workers better.
- Workers Static Assets may serve the frontend from the same Worker where appropriate.
- A `*.workers.dev` hostname is optional; do not enable it merely because the application uses a Worker.
- Attach `orvethen.biz.id` as a Worker custom domain/route only after verifying the zone, routing and DNS state.

**Option C — Pages frontend + Worker API/backend**
- Choose a hybrid only when a separate frontend deployment and Worker API provide a concrete benefit that outweighs extra configuration and operational complexity.
- Keep same-origin routing or explicit CORS/CSRF controls correct; never weaken authentication to make the split work.
- Pages and Worker domains/hostnames are optional and must be deliberately selected. Avoid exposing a second public API hostname unnecessarily.

Decision rules:
1. Prefer the smallest architecture that supports all implemented product requirements securely.
2. Preserve and reuse a working current architecture unless a measured incompatibility or operational reason justifies changing it.
3. Do not rewrite a working Worker app into Pages, or Pages app into Workers, solely for preference.
4. Do not deploy the same application twice without a clear need.
5. Keep `orvethen.biz.id` as the intended production domain regardless of the chosen platform. `*.pages.dev` and `*.workers.dev` are optional platform hostnames, not substitutes for the purchased domain.
6. Pages Functions execute on the Workers runtime; explain this distinction accurately. Pages is a deployment/product option, not a separate non-Worker JavaScript runtime.
7. Choose only Cloudflare Free capabilities. Verify current quotas, compatibility and any billing implications before provisioning.

After the ADR, implement the selected architecture with the minimum required config:
- Pages: exact project/build command/output directory and required Functions bindings.
- Workers: exact Worker entry point, static assets binding if needed, and only necessary runtime bindings.
- Hybrid: exact Pages project plus Worker API routing and security boundary.
- D1 binding/database ID only if the app actually requires D1; never use a placeholder ID in production.
- Keep local development and tests reproducible.
- Use `*.pages.dev` and/or `*.workers.dev` only if intentionally retained and protected as appropriate.
- Do not provision R2, Queues, Workflows, KV or Durable Objects unless a demonstrated requirement exists and the feature is within Rp0.

Use Cloudflare custom domain/route setup appropriate to the selected target. Inspect DNS before mutation. Do not overwrite unrelated A/AAAA/CNAME/MX/TXT records, email routing, verification records or existing services. Configure `www.orvethen.biz.id` only if a safe redirect is deliberately implemented; `www` is optional, root domain is the required production hostname.

If the domain is not an active zone in the connected Cloudflare account:
- Do not change registrar nameservers or domain ownership settings automatically.
- Report the exact nameservers Cloudflare requires and ask the founder to update them at the registrar.
- Do not expose the app publicly on an alternate hostname while waiting.
- Resume once the zone is active.


# 10. PRODUCTION D1 SAFETY

Before creating or modifying production D1:
1. Use `wrangler whoami` and inspect the authenticated account.
2. List existing D1 databases and verify whether `orvethen-production` already exists.
3. Never delete, reset, overwrite or recreate an existing database.
4. If the named DB exists, inspect migration history and data counts. Preserve existing data.
5. If creating a new DB, record its ID and configure it in production Wrangler environment.
6. Apply only additive, forward-only migrations after local migration tests and schema review.
7. Before applying migrations to an existing DB, export a remote SQL backup using Wrangler D1 export to a secure local file; do not commit it or upload it to public storage. Check available D1 Time Travel/backup capabilities.
8. Do not run destructive migrations, drop tables, truncate, rewrite audit history or alter existing production data without a separate explicit approval.
9. Apply migrations using the current Wrangler-supported command for the production environment and verify the applied migration ledger/schema after completion.
10. Verify production data is synthetic/empty before seeding. Do not copy local demo fixtures or personal data into production unless explicitly intended. If seeding demo data, mark it clearly and keep it minimal.

# 11. SECRETS AND ENVIRONMENT VARIABLES

Set production secrets only through Wrangler secret commands or Cloudflare's secure secret management. Never put values in `wrangler.jsonc`, `.dev.vars`, source, GitHub, logs or prompts.

Potential required secrets/non-secret vars (adapt names to actual code):
- `SESSION_SECRET`: high-entropy random secret, minimum 32 characters; generate securely in the Genspark local terminal or use a secure password generator without printing it. Store with `wrangler secret put`.
- Cloudflare Access issuer/team domain and Application AUD: non-secret production vars; exact values from the actual Access application.
- Founder email allowlist: treat as restricted config; do not expose publicly.
- External audit-anchor token: secret only if an external anchor provider is configured; use narrow scope.
- Any other secret must be justified and documented.

Never print secrets after setting them. Do not use shell tracing that could echo secret values. Confirm secret names exist, not values. Production must refuse startup/requests if required security config is missing.

# 12. PRODUCTION DEPLOYMENT GATES

Deployment is authorized by the founder in this task, but only after all mandatory gates pass:

**Gate 1 — Code**
- M9 changes are implemented with tests first.
- `npm run check` passes (lint, typecheck, tests, web build).
- `npm audit` reports no known vulnerabilities or all remaining advisories are documented and explicitly assessed.
- Production build artifact is generated.
- Browser smoke tests cover login, core cockpit, venture selection, approvals, grant, assignment, agent start/resume (mock only), logout/session expiry and mobile layout.
- No dev-only authentication path can work in production.

**Gate 2 — Security**
- Cloudflare Access policy protects the production hostname and only the founder is allowed.
- Worker validates Access JWT signature, issuer, audience and claims; missing/invalid JWT is rejected.
- Tenant isolation, policy, approval, audit, rate limit, CSRF and session tests pass.
- External audit anchoring is operational OR the founder explicitly accepts a documented, narrowly scoped residual risk in a separate approval. Do not silently waive this blocker.
- No secrets are in source or build assets.
- Provider adapters remain disabled/mock-only.

**Gate 3 — Cloudflare**
- Authenticated Cloudflare account is the intended BYOK account.
- Account plan/quotas allow all required resources without paid upgrade or billable usage.
- `orvethen.biz.id` is an active zone and the intended DNS/custom domain target.
- Production D1 database ID is real and bound only in production.
- Backups and forward-only migration plan are verified.
- TLS/certificate state is valid or Cloudflare is provisioning it.
- Access application is active and the founder allowlist is verified.

**Gate 4 — Release**
- Review exact files/diff and ensure no unrelated changes.
- Commit and push all verified code/docs to `genspark/opc-development`.
- Verify remote branch HEAD SHA.
- Deploy the Worker to Cloudflare production using Wrangler BYOK.
- Apply production D1 migrations in the safe order.
- Bind the root custom domain `orvethen.biz.id`.
- Do not deploy to `main` or create CI/CD.
- Do not publish a public unauthenticated app.

If any mandatory gate fails, **do not deploy**. Push safe completed work, preserve the working branch, and report exactly what the founder must do next. Do not claim production deployment succeeded.

# 13. DEPLOYMENT SEQUENCE

Use current Cloudflare documentation and the repository's pinned tooling. Inspect the relevant CLI help and dashboard state; do not guess commands or flags. First execute `wrangler whoami` if Wrangler is used, and verify the intended BYOK account.

1. Inspect existing Pages projects, Workers, D1 databases, routes, custom domains, DNS records, Access applications and current usage/quotas. Do not create duplicates.
2. Complete the architecture decision (Pages / Workers / hybrid) and record the reason in an ADR.
3. Confirm founder-only Access protection on the exact production hostname and configure the allow policy.
4. Set only required production variables and secrets securely.
5. Create or identify D1 only if required by the selected app architecture; preserve existing database/data and record actual binding IDs.
6. Export a secure backup if the production DB already contains data.
7. Apply only reviewed additive migrations after local tests; verify remote schema and migration ledger.
8. Run the full local check suite and production build for the selected target.
9. Deploy through the matching supported mechanism: Pages project deployment, Worker deployment, or both for a justified hybrid. No CI/CD.
10. Bind `orvethen.biz.id` to the selected production entry point using the correct Pages custom-domain or Worker custom-domain/route mechanism.
11. Retain `*.pages.dev` and/or `*.workers.dev` only when useful and deliberately configured; they are optional and must not bypass Access.
12. Verify `https://orvethen.biz.id` DNS, TLS, Access challenge, unauthorized denial and founder login.
13. Verify API authentication, D1 connectivity if used, health response, audit anchor, rate limiter and core UI journeys.
14. Record selected architecture, deployment target/project/Worker, deployment identifier, domain bindings, D1 state and smoke-test evidence. Redact sensitive IDs in public reports.
15. If post-deployment smoke tests fail, use the platform-appropriate safe rollback/redeployment procedure. A code rollback does not automatically reverse database migrations; never perform destructive DB rollback without separate approval.

Do not expose database IDs, account IDs, Access AUD values, secrets or internal diagnostic details in the public website or public report.

# 14. DOMAIN AND DNS RULES

- Primary production URL: `https://orvethen.biz.id`.
- The purchased domain is the required production identity. Do not replace it with a temporary workers.dev URL in the final status.
- Confirm the zone is active in the correct Cloudflare account before creating the custom domain.
- Cloudflare Custom Domains require an active zone and exact hostname matching. A Worker custom domain on the apex does not automatically cover `www`.
- Do not overwrite unrelated DNS records, MX records, email records, verification TXT records, or existing services.
- If a conflicting apex CNAME or existing site is present, inspect and report before replacing it.
- If registrar nameserver changes are required, give the exact nameserver values and pause for the founder; do not change registrar settings automatically.
- Access must protect the primary app domain before public exposure.

# 15. WHAT MUST NOT HAPPEN

- No paid service, plan upgrade, paid API, prepaid credit or billable usage.
- No CI/CD or GitHub Actions.
- No public unauthenticated production access.
- No live AI/model/provider/scraping calls.
- No unrelated project or venture integration.
- No production data deletion/reset, destructive migration or unreviewed schema changes.
- No secret in code, logs, GitHub or chat.
- No force-push, branch rewrite or commit to main.
- No false claim of complete security, tamper-proof audit, legal clearance, or production success.
- No registrar/name server changes without the founder taking the manual action.
- No domain substitution.

# 16. FINAL REPORT — MUST BE EVIDENCE-BASED

Report in Indonesian with:
1. Overall status: completed / partially completed / blocked.
2. Actual repository, branch and before/after remote SHA.
3. New M9 tasks completed and tests added.
4. Full test/lint/typecheck/build/audit results.
5. Cloudflare account identity confirmation (do not expose sensitive IDs).
6. Selected platform deployment target (Pages project and/or Worker name/version), deployment ID and status.
7. Primary URL: `https://orvethen.biz.id`.
8. Access policy state and founder-only login verification (never disclose tokens).
9. Production D1 name, migration state, backup evidence and whether it was newly created or pre-existing.
10. Domain/zone/TLS/DNS status.
11. Audit anchor mechanism and residual risk.
12. Rate-limiting design and quota implications.
13. Confirmation that no paid resources/upgrade/credit top-up were used.
14. Confirmation that no CI/CD, unrelated data or provider calls were used.
15. Exact blockers/manual steps if incomplete.

Use these status words accurately:
- **PUSHED** only when the remote GitHub branch head is verified.
- **DEPLOYED** only when Cloudflare confirms the production deployment.
- **DOMAIN LIVE** only when HTTPS and DNS are verified.
- **PRODUCTION ACCESS VERIFIED** only when Access authentication and application authorization both pass.
- **PRODUCTION READY** only when all mandatory gates pass and the founder acceptance report says GO.

---

# START EXECUTION

Continue from the actual remote HEAD of `genspark/opc-development`; do not assume the old baseline SHA is still current and do not repeat M0–M8. Implement the remaining M9 security/UX/data-contract work, run all checks, review and push verified commits to that branch. Then inspect and compare Pages, Workers and hybrid deployment options, select the simplest secure Rp0 architecture based on the real code, and deploy to `https://orvethen.biz.id` only after every mandatory production gate passes and the founder's Cloudflare BYOK account, active zone, Access identity, required secrets and free quotas are verified.

Pages is valid; Workers is valid; hybrid is valid when justified. None is mandatory. Preserve `*.pages.dev` and/or `*.workers.dev` only as optional platform hostnames. Never change the registrar nameservers automatically, buy another domain, create paid resources, expose an unauthenticated app, or bypass an unmet gate. If any required founder-only action or account permission is unavailable, stop and give the exact manual step. Do not bypass the requirement.

**END OF ORVETHEN PRODUCTION READINESS & DEPLOYMENT MASTER PROMPT**
