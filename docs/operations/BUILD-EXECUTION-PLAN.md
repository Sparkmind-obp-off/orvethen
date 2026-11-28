# ORVETHEN OPC Agentic OS — Build Execution Plan

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

Status: implementation plan  
Default mode: local development / preview only  
Production status: not authorized  
Budget: Rp0 by default; no paid service, actor, API credit, or prepaid resource without explicit founder approval.

## 1. Delivery principles

1. Build the OPC platform as a clean, independent product. Existing ventures are later tenants/use cases, not architectural parents.
2. Ship a secure, usable control plane before adding autonomous execution.
3. Prefer deterministic workflows and ordinary application code over agents where they are sufficient.
4. Keep provider integrations disabled until individually reviewed and explicitly enabled.
5. Keep venture data isolated by default.
6. Make every consequential action attributable, permission-checked, auditable, and verifiable.
7. Do not treat documentation completion as software completion.

## 2. Milestones and exit criteria

### M0 — Repository and developer harness
Deliver:
- Inspect repository state, branch, package manager, runtime, existing code and tests.
- Establish documented local setup, environment variable schema, lint/typecheck/test/build commands.
- Add safe example configuration with placeholders only; never commit secrets.
- Add baseline architecture decision records and a change log.

Exit criteria:
- A clean checkout can install and run the documented checks.
- No production credentials or paid dependencies are required.
- Existing files and conventions are preserved unless a change is justified.

### M1 — Identity, organization and tenant control plane
Deliver:
- Organization and founder principal model.
- Venture registry, memberships, shared-service grants and tenant context.
- Department, role, competency and workforce-instance catalogues.
- Explicit venture context on every tenant-scoped request and record.

Exit criteria:
- Cross-venture access is denied by default.
- Tests prove authorized access works and unauthorized tenant access fails.
- Founder ownership and authority are represented explicitly.

### M2 — Policy, approvals and audit
Deliver:
- Central policy decision service with default-deny behavior.
- A0–A4 autonomy levels.
- Approval requests with exact action, target, scope, payload hash, risk, cost, expiry and recovery notes.
- Append-only audit events and evidence references.
- Global and venture-scoped pause / kill switches.

Exit criteria:
- High-risk, public, financial, legal, destructive, privileged and production actions require approval unless a narrow written delegation applies.
- Payload changes invalidate approval.
- Every allow/deny/approval decision is traceable.
- Tests cover expiry, replay, scope mismatch and denied-by-default behavior.

### M3 — Task and workflow engine
Deliver:
- Task lifecycle, dependencies, assignment, retries, cancellation and deadlines.
- Durable job orchestration using the selected Cloudflare primitives only where justified.
- Idempotency keys and bounded retry policies.
- Human review and escalation states.

Exit criteria:
- Duplicate delivery does not duplicate consequential work.
- Failed jobs can be inspected and safely retried.
- Cancellation and kill switches stop further execution.

### M4 — Organization and workforce runtime
Deliver:
- Role-to-capability matching.
- Dynamic agent-instance creation on demand, not one always-on agent per title.
- Mandates, inputs, outputs, allowed tools, authority, KPIs and evaluation rubrics per role.
- Compatible role combination rules and mandatory independent review for consequential work.

Exit criteria:
- Task assignment explains why a role/instance was selected.
- Incompatible duties are separated.
- Workforce instances cannot exceed their granted authority.

### M5 — Model and agent runtime
Deliver:
- Model/provider abstraction and routing policy.
- Prompt/version registry, structured input/output contracts and validation.
- Tool broker that checks permissions and policy before every call.
- Context isolation by organization and venture.
- Budget/cost guardrails and provider kill switches.

Exit criteria:
- No provider is called unless configured, enabled and permitted.
- No silent paid fallback or credit consumption.
- Model output is treated as untrusted until schema-validated and policy-checked.
- Agent execution is reproducible enough to audit.

### M6 — Multi-venture operating cockpit
Deliver:
- Portfolio overview and venture workspaces.
- Shared workforce and shared services with explicit grants.
- Separate venture goals, plans, metrics, tasks, artifacts and operating records.
- Consolidated reporting that respects data access boundaries.

Exit criteria:
- A shared service can serve multiple ventures without leaking tenant data.
- Founder can pause a venture independently of the platform.

### M7 — Provider capability adapters
Deliver:
- Capability-first adapter contracts.
- Provider registry containing capability, data class, terms, region, cost model, quotas, security status and enablement state.
- Initial adapters only for providers that pass review and have an approved free/BYOK path.

Exit criteria:
- Provider is disabled by default.
- Adapter contract tests and failure-mode tests exist.
- Cost ceiling, rate limits, data handling and fallback behavior are explicit.
- No paid provider or actor is activated without founder approval.

### M8 — Hardening and owner acceptance
Deliver:
- Threat model, tenant-isolation review, permission matrix and incident runbook.
- Backup/restore and migration rehearsal.
- Accessibility and critical-flow tests.
- Operational dashboards and audit export.
- Founder acceptance checklist.

Exit criteria:
- All critical security tests pass.
- Known limitations and operational costs are documented.
- Production deployment, production database changes and public launch remain separate approval gates.

## 3. Required test strategy

- Unit tests for policy decisions, role matching, tenant scoping, state transitions and cost rules.
- Integration tests for database constraints, API authorization, queue/workflow behavior and audit persistence.
- Contract tests for every provider adapter.
- End-to-end tests for founder approval, task execution, venture isolation, cancellation and kill switch.
- Security tests for IDOR, privilege escalation, prompt injection boundaries, replay, approval tampering and secret exposure.
- Migration tests against disposable databases before any production migration.

For behavior changes, use test-driven development: write a failing test, implement the minimum behavior, then refactor. Discover the repository's actual test commands before assuming a toolchain.

## 4. Build order and scope control

Build in milestone order. Do not begin multi-agent orchestration before identity, tenancy, policy and audit controls are working. Do not add provider integrations before the capability contract and cost/permission guardrails exist. Do not introduce Durable Objects, vector databases, service meshes or extra infrastructure without a demonstrated requirement.

## 5. Approval gates

Founder approval is required before:
- Any paid subscription, actor, API credit or prepaid billing.
- Any external account creation or provider activation.
- Production secrets, production database migrations or production deployment.
- Public publishing, customer messaging, financial transactions, legal commitments or destructive actions.
- Sharing venture data across tenant boundaries.

## 6. Current completion rule

A milestone is complete only when its deliverables exist in the repository, checks have actually run, results are recorded, and exit criteria are met. A plan, mockup, generated website or agent research result is not proof of implementation.
