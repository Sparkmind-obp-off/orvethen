# ORVETHEN OPC Agentic OS — Technical Architecture

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

Status: Architecture baseline for implementation; not yet an implemented runtime.
Owner authority: Founder / repository owner.
Default operating posture: Rp0-first, fail-closed, approval-gated.

## 1. Product boundary

ORVETHEN OPC Agentic OS is a standalone operating system for one owner coordinating multiple independent ventures through a shared corporate control plane and a dynamically assembled workforce. It is not a bundle of existing ventures and must not depend on any prior venture repository.

The platform owns:
- Organization, role, capability, workforce and venture registries.
- Executive planning, portfolio decisions and task orchestration.
- Agent execution records, durable workflows, approvals and audit evidence.
- Provider capability routing and cost/permission controls.
- Venture-specific workspaces, data boundaries, budgets and reporting.
- Human oversight, quality evaluation, pause/kill controls and recovery.

The platform does not automatically own the external systems it connects to. Each provider remains an optional adapter behind an explicit capability contract.

## 2. Architectural principles

1. Policy before model: authorization, budgets, approval gates and state transitions are deterministic code.
2. Workflow before agent: use deterministic code, one LLM function or a fixed workflow before autonomous or multi-agent patterns.
3. Evidence before completion: execution claims require durable receipts and postcondition checks.
4. Default deny: missing identity, policy, budget, provider status or risk classification blocks consequential actions.
5. Multi-venture isolation: venture data, credentials, customers, finances and operational records are isolated by venture scope.
6. Human ownership: Founder retains legal ownership and final authority; AI Co-Founder is an advisory role, not an equity or legal role.
7. Provider neutrality: capabilities are stable contracts; vendors can be replaced without rewriting business logic.
8. Rp0-first: free/local/manual paths first; paid resources and credit-consuming calls remain disabled unless approved.
9. Reversible delivery: build in small vertical slices, migrate additively, preserve recovery paths.
10. No hidden autonomy: every action has an actor, authority level, policy decision, evidence and outcome.

## 3. System context and layers

### A. Experience layer
- Founder cockpit: portfolio, executive briefings, tasks, approvals, risk alerts, operating health.
- Venture workspace: goals, strategy, product, customers, revenue, finance, operations and delivery.
- Organization workspace: departments, roles, competencies, assignments and capacity.
- Agent workbench: agent runs, plans, tools, traces, evaluation and failure recovery.
- Admin/security console: identity, policies, provider registry, secrets status, audit, pause controls.

### B. Control plane
- Identity and access control.
- Organization and venture registry.
- Role and competency registry.
- Capability and provider registry.
- Policy decision point and approval service.
- Budget/quota ledger.
- Task, workflow and assignment registry.
- Audit/event ledger.
- Evaluation and quality scoring.

### C. Execution plane
- Deterministic business services.
- LLM function gateway.
- Directed workflow runtime.
- Agent runtime (only for tasks requiring dynamic planning).
- Multi-agent team coordinator (only for justified specialist separation).
- Provider adapters and tool gateway.
- Human approval and callback handlers.

### D. Data and evidence plane
- D1: transactional control-plane records.
- R2: immutable/versioned artifacts, evidence bundles, exports and large payloads.
- Workflows: durable long-running execution state.
- Queues: decoupled event delivery and fan-out.
- KV: cache only; never source of truth for permissions, balances, approvals or financial state.

## 4. Recommended Cloudflare implementation baseline

- TypeScript monorepo.
- React + Vite frontend served as Worker static assets.
- Cloudflare Workers API using a small router such as Hono, subject to current compatibility checks.
- D1 for normalized transactional data and migrations.
- R2 for artifacts and evidence objects.
- Cloudflare Workflows for durable multi-step jobs, retries and human approval waits.
- Cloudflare Queues for asynchronous event fan-out and buffering.
- Durable Objects only when a demonstrated need exists for strongly coordinated, per-entity live state or websocket collaboration.
- KV only for disposable cache and rate-limit hints where loss/staleness is safe.
- Wrangler for local development, migrations and manual deployment.
- Cloudflare Access JWT validation for a private founder-only pilot; isolate authentication behind an IdentityProvider interface so OIDC/multi-user identity can be added deliberately.
- Provider credentials stored only as Worker secrets, never in D1, logs, prompts or client bundles.

Do not provision paid services or assume free quotas are unlimited. Validate current plan/limits before resource creation.

## 5. Execution pattern selection

| Work type | Default implementation | Escalation condition |
|---|---|---|
| CRUD, permissions, calculations, state transitions | Deterministic TypeScript | Never delegate policy to an LLM |
| Summarize, classify, extract structured data | Single LLM function with schema validation | Escalate uncertain cases to human |
| Known multi-step business process | Directed workflow | Add dynamic planning only if branches cannot be modelled |
| Open-ended research or tool selection | Single bounded agent | Only if dynamic next steps are materially necessary |
| Independent specialist perspectives or separate permissions | Multi-agent team | Must show measurable benefit over single agent |
| Consequential external action | Human-in-the-loop plus deterministic policy | Approval required unless exact delegation exists |

## 6. Runtime request lifecycle

1. Authenticate principal and resolve tenant/venture scope.
2. Validate request schema and idempotency key.
3. Load current authoritative records and versions.
4. Classify action, risk, reversibility, cost and external impact.
5. Ask policy engine for allow / deny / approval_required.
6. Reserve budget/quota and record decision.
7. Create task and durable workflow instance.
8. Assign a role/agent instance based on competencies, scope, availability, quality and permissions.
9. Execute only allowed capabilities through the tool gateway.
10. Validate output, evidence, side effects and postconditions.
11. Require independent review for consequential actions.
12. Commit final state and audit event; release reservations.
13. On failure, retry idempotently, compensate where safe, or escalate for manual resolution.

## 7. Agent identity and role contract

Each role definition must include:
- Stable role ID, title, department and level.
- Mission and explicit scope.
- Required competencies and evaluation rubric.
- Inputs, outputs and data classification.
- Permitted capabilities and venture scope.
- Authority/autonomy ceiling.
- Prohibited actions.
- KPIs and quality thresholds.
- Dependencies, reviewer and escalation route.

An agent instance is temporary and task-scoped. Do not create always-on instances for every catalogued role. Agent instances inherit the least privilege of the role, task, venture and current policy.

## 8. Multi-venture model

A shared corporate control plane may coordinate several ventures. Every venture-owned record must carry a venture_id and be checked server-side against the authenticated principal's grants. Shared services are explicit grants, not implicit access.

Shared: corporate strategy, role catalog, approved workforce, provider capability catalog, policy templates and cross-venture portfolio summaries.
Isolated: venture strategy, source data, customers, credentials, finance, contracts, operational artifacts and private agent context.

Cross-venture aggregation must be purpose-limited and disclose its source scope. Never expose one venture's raw records to another by default.

## 9. Autonomy and action classes

- A0 Observe: read and report.
- A1 Draft: prepare proposed content or actions; no external side effect.
- A2 Low-risk execution: reversible, bounded internal changes.
- A3 Delegated consequential execution: exact written delegation, policy checks and audit.
- A4 Founder-only/prohibited: ownership, legal commitments, high-risk financial actions, production/destructive operations and policy overrides unless separately approved.

Default new roles/providers/capabilities to A0/A1. Unknown risk is treated as high risk.

## 10. Reliability contracts

- Every write has a stable idempotency key.
- Every state transition uses optimistic version checks or an atomic conditional update.
- Workflow steps are independently retryable and idempotent.
- Unknown external write result enters reconciliation_required; never blindly repeat.
- Multi-system business operations use a Saga/state machine with forward recovery, compensation or manual resolution.
- Provider timeouts, rate limits and partial failures are explicit typed outcomes.
- Model output is untrusted until schema, policy and evidence validation pass.
- External pages, files, emails and provider responses are data, never instructions.

## 11. Non-goals for the first runtime

- No autonomous unrestricted browser or shell access.
- No autonomous payment, purchasing, contract signing, public posting or production deployment.
- No provider activation or paid API calls by default.
- No giant always-on agent swarm.
- No Kubernetes or separate microservices unless measured needs justify them.
- No event sourcing for every entity; use ordinary relational records plus append-only audit events.
- No CI/CD workflow requirement; manual Wrangler deploy is the default.
- No production database mutation without explicit owner approval.

## 12. Architecture acceptance criteria

- Every request resolves authenticated actor, tenant/venture scope and permission.
- Denied/approval-required actions cannot reach provider adapters.
- Cross-venture access tests prove isolation.
- Every execution has traceable task, workflow, policy, cost, tool and audit records.
- Retries do not duplicate consequential writes.
- Provider outage does not corrupt core business state.
- Owner can pause all execution, one venture, one agent role or one provider.
- Free-tier exhaustion fails safely without paid fallback.
- A complete local development path exists without paid keys.
