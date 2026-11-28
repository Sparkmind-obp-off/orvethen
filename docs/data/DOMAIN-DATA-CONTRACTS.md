# Domain Data Model and API Contracts

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

Status: implementation contract baseline. Physical schema must be delivered as versioned SQL migrations.

## 1. Tenant and venture scoping

Every request must resolve:
- principal_id: authenticated human or system principal.
- organization_id: OPC organization.
- venture_id: required for venture-owned data; nullable only for corporate shared records.
- actor_type: human | system | agent.
- actor_instance_id: nullable stable instance identifier.
- request_id and trace_id.

Never trust organization_id or venture_id supplied by the client without checking grants server-side.

## 2. Core entities

| Entity | Key fields | Notes |
|---|---|---|
| organizations | id, name, status, created_at | Single OPC organization initially |
| principals | id, type, external_subject, status | Human/system/agent identity |
| memberships | id, principal_id, organization_id, role, status | Org-level access |
| ventures | id, organization_id, slug, name, status, data_classification | Venture boundary |
| venture_grants | id, principal_id, venture_id, permission_set, expires_at | Explicit cross-venture grant |
| departments | id, organization_id, parent_id, name | Org chart |
| role_definitions | id, department_id, code, mandate, authority_level, schema_version | Stable role catalog |
| competencies | id, code, description | Capability vocabulary |
| role_competencies | role_id, competency_id, minimum_level | Role requirements |
| workforce_instances | id, role_id, principal_id, status, scope | Temporary staffing instances |
| capabilities | id, name, contract_version, risk_class, enabled | Abstract tools/functions |
| providers | id, name, status, cost_class, trust_state | Provider inventory |
| provider_adapters | id, provider_id, capability_id, status, config_ref | Adapter mapping, no secret values |
| policies | id, scope_type, scope_id, version, rules_json, status | Deterministic policy config |
| tasks | id, venture_id, created_by, goal, status, risk_class, idempotency_key | Business work item |
| task_assignments | id, task_id, workforce_instance_id, assignment_role | Assignment and review |
| workflow_runs | id, task_id, workflow_name, provider_instance_id, status | Durable execution linkage |
| approvals | id, action_hash, requested_by, approver_id, status, expires_at | Exact payload approval |
| budget_accounts | id, scope_type, scope_id, period, limit_units, used_units, reserved_units | Internal quota ledger |
| budget_reservations | id, task_id, amount_units, status | Reserve before execution |
| artifacts | id, venture_id, object_key, content_type, checksum, classification | R2 metadata |
| evidence_records | id, task_id, source_type, source_ref, captured_at, integrity_hash | Provenance |
| agent_runs | id, task_id, role_id, model_ref, status, quality_score | Execution trace index |
| tool_invocations | id, task_id, capability_id, provider_id, request_hash, status | Tool audit index |
| audit_events | id, actor_id, venture_id, action, target_type, target_id, payload_hash, occurred_at | Append-only evidence |
| evaluations | id, task_id, evaluator, rubric_version, result, score | Quality evidence |
| system_controls | id, scope, control_name, enabled, changed_by | Pause/kill switches |

Use text UUID/ULID identifiers, UTC ISO timestamps, explicit status enums and schema versions. Add indexes for organization_id, venture_id, status, created_at, task_id and idempotency keys as appropriate.

## 3. Data isolation invariants

- All venture-owned tables include venture_id directly or through a validated parent relation.
- Every repository/service method accepts an authorization context; avoid raw unscoped query helpers.
- Foreign keys and unique constraints include tenant/venture scope where applicable.
- Cross-venture queries require an explicit grant and purpose.
- Corporate shared records are marked with scope_type=organization, not represented by a fake venture.
- Tests attempt horizontal privilege escalation across two synthetic ventures.
- Artifacts use opaque object keys; access is authorized through Worker before issuing a short-lived download URL or streaming content.
- Agent memory is task-scoped by default; venture memory is separately permissioned and retrieved, not treated as model authority.

## 4. API conventions

Base path: `/api/v1`.
- JSON request/response.
- Stable error envelope: `{ error: { code, message, request_id, retryable, details? } }`.
- Cursor pagination for collections.
- Validate request and response schemas at boundaries.
- Require `Idempotency-Key` for consequential POST operations.
- Use ETags or explicit `version` for optimistic concurrency.
- Never expose provider secrets or raw internal policy configuration to browser clients.

### Initial route groups

- `GET /health` — liveness only; no secrets.
- `GET /api/v1/me` — current principal and authorized scope.
- `GET/POST /api/v1/ventures` — venture registry (owner only for writes).
- `GET /api/v1/organization` — org chart and departments.
- `GET/POST /api/v1/roles` — role catalog.
- `GET/POST /api/v1/tasks` — task management.
- `GET /api/v1/tasks/:id` — task details and timeline.
- `POST /api/v1/tasks/:id/execute` — request execution; policy check required.
- `GET /api/v1/approvals` — pending approvals.
- `POST /api/v1/approvals/:id/decision` — owner decision against immutable action hash.
- `GET /api/v1/providers` — provider capability/status inventory.
- `POST /api/v1/controls/pause` — founder-only pause control.
- `GET /api/v1/audit` — scoped audit trail.
- `GET /api/v1/usage` — quotas, reservations and usage.

## 5. Approval contract

An approval binds to:
- action_type and target identifier.
- exact normalized payload hash.
- venture and principal scope.
- reason and expected outcome.
- risk and reversibility.
- estimated cost/usage and budget reservation.
- provider/capability/model versions.
- expiry and one-time nonce.

Any material payload, target, scope, provider or cost change invalidates the approval and requires a new approval. Approval is not a general-purpose permission grant.

## 6. Task lifecycle

`draft → ready → policy_check → awaiting_approval | queued → running → validating → succeeded | failed | cancelled | reconciliation_required`

A task cannot jump directly from draft to running. A failed task retains evidence and typed failure. A cancellation request does not imply a remote operation was rolled back.

## 7. Event envelope

```json
{
  "event_id": "evt_<stable-id>",
  "event_type": "task.created",
  "schema_version": 1,
  "occurred_at": "2026-11-28T00:00:00.000Z",
  "organization_id": "org_<id>",
  "venture_id": "ven_<id-or-null>",
  "actor": {"type": "human", "id": "principal_<id>"},
  "correlation_id": "corr_<id>",
  "payload": {}
}
```

Events are at-least-once. Consumers must deduplicate by event_id and make handlers idempotent.

## 8. Database rules

- D1 migrations live in `migrations/` and are numbered/ordered.
- Enable foreign keys and use explicit constraints.
- Do not rely on KV for uniqueness, balances or authorization.
- Use atomic conditional updates for state transitions and budget reservations.
- Keep audit events append-only through application-level restrictions.
- Do not store secrets, raw credentials, or full unbounded model transcripts in D1.
