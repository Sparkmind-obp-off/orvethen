# Cloudflare Reference Architecture

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

Status: proposed implementation baseline; resource provisioning and deployment are not authorized by this document.

## 1. Deployment topology

```
Browser
  |
  v
Cloudflare Access (private pilot identity boundary)
  |
  v
Worker + Static Assets
  |-- React/Vite application
  |-- API router / service layer
  |-- authentication + venture scope middleware
  |-- policy and approval services
  |-- provider/tool gateway
  |
  +--> D1: transactional control-plane database
  +--> R2: artifacts, evidence, exports
  +--> Workflows: durable business/agent execution
  +--> Queues: asynchronous fan-out and buffering
  +--> KV: disposable cache only (optional)
  +--> Durable Objects: later, only for justified coordination
  +--> External providers: disabled adapters until owner enables them
```

## 2. Resource responsibilities

| Resource | Responsibility | Must not be used for |
|---|---|---|
| Workers | API, business services, authorization, policy, adapters | Unbounded long-running loops |
| Static Assets | Deliver application frontend | Secrets or private business data |
| D1 | Users, ventures, roles, tasks, approvals, policies, budgets, audit index | Large binary artifacts or model memory |
| R2 | Documents, research evidence, generated files, execution bundles | Authorization source of truth |
| Workflows | Durable multi-step orchestration, retries, approval waits | Replacing policy decisions |
| Queues | Async delivery, fan-out, buffering, telemetry events | Exactly-once assumptions |
| KV | Cache and non-authoritative hints | Financial ledger, approvals, access grants |
| Durable Objects | Per-key coordination, live collaboration, websocket state | Default persistence for all entities |

## 3. Environment isolation

Maintain separate resources and credentials for:
- local: Wrangler local bindings, synthetic data, no production secrets.
- development: isolated D1/R2/queues/workflows; fake providers by default.
- staging: optional and only if free quotas permit; synthetic or explicitly sanitized data.
- production: separate resources, explicit owner gate, fail-closed settings.

Environment names, resource IDs and secrets must be explicit in Wrangler configuration. Never reuse development D1/R2 identifiers in production. Never copy production data to local or staging by default.

## 4. Rp0-first resource policy

The default is to remain on free allowances and stop before any charge:
- Do not switch to Workers Paid.
- Do not enable paid add-ons or paid provider plans.
- Do not create resources whose current plan requires a paid subscription.
- Do not allow silent paid fallback.
- Configure available spending limits and usage alerts where the account supports them.
- Set conservative request, workflow, queue and storage budgets in application policy.
- On quota exhaustion: pause/defer safely, surface a clear owner alert, preserve task state.

Free quotas and product pricing change. The implementation agent must verify the official pricing/limits pages on the day of execution and record the checked date and plan. A free tier is bounded, not unlimited.

## 5. Initial architecture choices

### Recommended first pilot
- One Worker application with static assets and API routes.
- One development D1 database with SQL migrations.
- One development R2 bucket for private artifacts.
- Workflows for multi-step execution, created only after local workflow tests pass.
- Queues only for tasks that need decoupled fan-out/buffering.
- No Durable Objects until concurrency or live coordination requires them.
- Cloudflare Access for a private owner-only pilot; identity abstraction for later OIDC.
- All provider adapters disabled; mock adapters enabled.

### Why not begin with many Workers?
A modular monolith keeps authorization, policy, transaction boundaries and debugging understandable. Split services only when independent scaling, security boundaries or deployment cadence materially require it.

## 6. Secrets and configuration

- Use `wrangler secret put` for secret material.
- Keep non-secret environment configuration in Wrangler vars.
- Never commit .dev.vars, .env, API keys, Access tokens, OAuth refresh tokens or private keys.
- Never store provider credentials in D1 or R2.
- Redact secrets and personal data from logs, traces, test snapshots and AI prompts.
- Add a secret inventory that records provider name, purpose, owner, scope and rotation date, but never the secret value.
- No key is created or connected by the implementation agent.

## 7. Database migration and backup rules

- Migrations are ordered, immutable and committed.
- Local migrations run automatically in tests.
- Development migration requires a reviewed command and a backup/snapshot plan.
- Production migration requires explicit owner approval and a documented rollback/recovery procedure.
- Use D1 Time Travel where available; do not assume it replaces logical exports or tested recovery.
- Test restore procedures using non-production data.
- Migrations must be additive where practical; destructive cleanup is a separate approved change.

## 8. Manual deployment

No GitHub Actions or CI/CD is required for the initial build.
- Local: `npm run dev` / Wrangler local.
- Tests: `npm test`, typecheck, lint, migration tests.
- Development deploy: explicit manual Wrangler command after tests and owner confirmation.
- Production deploy: prohibited until owner explicitly approves exact environment, commit SHA, migration plan and rollback plan.

The implementation agent must not run a production deploy, create paid resources, alter account billing, or mutate production data.

## 9. Observability

Record structured events with:
- request_id, trace_id, task_id, workflow_id, actor_id, venture_id.
- action/capability, policy decision, approval reference.
- provider and model identifier (never credentials).
- start/end, latency, retry count, token/usage estimate when available.
- outcome, error category, postcondition status.

Provide owner-facing usage/cost dashboard. Avoid logging raw prompts, secrets, private customer content or full provider payloads by default.

## 10. Verified official references

- Workers platform overview: https://developers.cloudflare.com/workers/
- Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- D1 limits: https://developers.cloudflare.com/d1/platform/limits/
- Storage product selection: https://developers.cloudflare.com/workers/platform/storage-options/
- Workflows guide: https://developers.cloudflare.com/workflows/get-started/guide/
- Workflows rules/idempotency: https://developers.cloudflare.com/workflows/build/rules-of-workflows/
- Workflows retries: https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/
- Workflows limits: https://developers.cloudflare.com/workflows/reference/limits/

Important current observations from the official documentation checked 2026-11-28:
- Workers Free lists 100,000 requests/day and 10 ms CPU per invocation; limits are strict and should be budgeted.
- D1 Free lists up to 10 databases and 500 MB per database, with lower per-invocation query limits than Paid.
- R2 lists a free monthly allowance, but operations/storage beyond it can incur charges.
- Workflows is available on Free and Paid plans, but usage dimensions and limits still apply; never treat it as unlimited.
- Durable Objects and other features may have plan/usage constraints; validate before selecting them.

This document is an engineering baseline, not a promise that every service remains free under every usage pattern.
