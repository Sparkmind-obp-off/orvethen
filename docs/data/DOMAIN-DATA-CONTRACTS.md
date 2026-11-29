# Domain Data Model and API Contracts

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

**Status: reconciled against the implementation (M9 Phase D3).** Sections 1-9 describe what the code at this commit
actually does. Anything not implemented is listed only in section 10 ("Planned, not implemented") and in the
discrepancy register (section 11). The physical schema is the ordered, additive SQL in `migrations/0001`-`0010`;
tests apply those exact files (`test/helpers.ts`).

## 1. Tenant and venture scoping

Every authenticated request resolves a `Ctx` (`src/lib/context.ts`, `resolveCtx`) **from the database**, never from
the client:

| Field | Source |
|---|---|
| `principalId` | Cloudflare Access JWT subject mapped through `principals.external_subject` (production), or the signed `orv_session` cookie (local only) |
| `orgId`, `orgRole` | `principals.organization_id`, `memberships.role` (`founder`, `executive`, `auditor`, `member`) |
| `actorType` | `human` \| `system` \| `agent` (from the principal row; run approvals use `agent` for the requester) |
| `actorInstanceId` | nullable `agent_instances.id` |
| `requestId` | generated per request (`req_<ulid>`), returned in every error envelope |

A client-supplied `organization_id` or `venture_id` is never trusted. The venture always comes from the URL path and is
authorized by `authorizeVenture(ctx, ventureId, permission)` (`src/domain/access.ts`):

- Human founder: all ventures of the organization.
- Everyone else: only through a `venture_grants` row that is not revoked, not expired, and contains the permission.
- Agent instances: capped to `AGENT_INSTANCE_PERMISSIONS` and to their own venture.
- A denial writes an audit event (`access.<permission>`, decision `deny`) and returns `403` without revealing whether the venture exists.

Permissions (`PERMISSIONS`): `venture:read`, `task:read`, `task:create`, `task:execute`, `workforce:read`,
`workforce:assign`, `approval:request`, `audit:read`, `aggregate:read`.

## 2. Physical schema (as migrated)

All identifiers are text prefixed ULIDs; timestamps are UTC ISO-8601 text; status columns carry `CHECK` enums.

| Migration | Tables / objects |
|---|---|
| 0001 control plane | `organizations`, `principals`, `memberships`, `ventures`, `venture_grants`, `departments`, `system_controls`, `delegations`, `shared_service_grants`, `audit_events` (+ triggers `audit_no_update`, `audit_no_delete`) |
| 0002 policy + approvals | `approvals` |
| 0003 tasks | `tasks`, `task_dependencies` |
| 0004 workforce | `role_definitions`, `competencies`, `role_competencies`, `workforce_candidates`, `candidate_competencies`, `agent_instances`, `assignments` |
| 0005 runtime | `prompt_versions` (immutable trigger), `agent_runs`, `agent_steps` |
| 0006 capabilities | `capabilities`, `providers`, `provider_adapters`, `provider_usage` |
| 0007 identity binding | `principals.external_subject` uniqueness/index for IdP subject mapping |
| 0008 rate limits | `rate_limits(bucket, window_start, hits, expires_at)` |
| 0009 audit anchor | `audit_anchor_log` (append-only triggers) |
| 0010 tx guard | `tx_guard(precondition_ok CHECK ...)` used to abort a D1 batch atomically |

Key columns (verified against the migrations):

| Table | Columns |
|---|---|
| organizations | id, name, status, is_demo, created_at |
| principals | id, organization_id, type, display_name, external_subject, status, created_at |
| memberships | id, principal_id, organization_id, role, status, created_at |
| ventures | id, organization_id, slug, name, status, data_classification, is_demo, created_at |
| venture_grants | id, organization_id, principal_id, venture_id, permissions (JSON array), granted_by, expires_at, revoked_at, created_at |
| tasks | id, organization_id, venture_id, title, goal, status, priority, action_type, payload_json, payload_hash, risk_class, estimated_cost_units, requires_review, idempotency_key, created_by, assignee_instance_id, approval_id, deadline_at, attempts, max_attempts, next_attempt_at, lease_owner, lease_expires_at, last_error, result_hash, result_by, reviewed_by, cancel_note, version, created_at, updated_at |
| assignments | id, organization_id, venture_id, task_id, instance_id, assignment_role (`assignee`\|`reviewer`), status, created_by, created_at, released_at |
| approvals | id, organization_id, venture_id, action_type, target_type, target_id, payload_hash, payload_json, rationale, risk_class, autonomy_level, estimated_cost_units, recovery_plan, nonce, status, requested_by, decided_by, decision_reason, decided_at, expires_at, consumed_at, consumed_idempotency_key, created_at |
| agent_runs | id, organization_id, venture_id, task_id, instance_id, prompt_version_id, prompt_hash, provider_id, model_ref, output_schema_name, status, input_json, input_hash, max_steps, step_count, deadline_at, token_budget, tokens_used, cost_budget_units, cost_used_units, malformed_count, pending_json, result_json, result_hash, error_code, created_by, version, created_at, updated_at |
| audit_events | id, organization_id, venture_id, seq, actor_id, actor_type, action, target_type, target_id, decision, approval_id, payload_hash, evidence_ref, request_id, occurred_at, prev_hash, hash |

Foreign keys and `UNIQUE (organization_id, seq)` on `audit_events` enforce the chain; every venture-owned table carries
`venture_id` directly.

## 3. Data isolation invariants (verified by tests)

- Every domain function takes a `Ctx`; there is no unscoped query helper exposed to routes.
- `test/m1-tenancy.test.ts`, `test/m9-routes.test.ts` and the browser smoke script exercise horizontal escalation
  across two synthetic ventures (member without grant: `403` on both; grant creates access; revoke removes it).
- Grants are the only cross-venture mechanism; they expire and can be revoked; a revoked grant cannot be revoked again (`404`).
- Agent memory/artifacts: **not implemented** (no R2/artifact store). See section 10.

## 4. API conventions (implemented)

Base path `/api/v1`. JSON only. Error envelope (all errors, including unexpected ones, which are masked as `internal`):

```json
{ "error": { "code": "forbidden", "message": "...", "request_id": "req_...", "retryable": false, "details": {} } }
```

| Code | HTTP |
|---|---|
| unauthenticated | 401 |
| forbidden, policy_denied | 403 |
| not_found | 404 |
| validation_failed | 400 |
| conflict, approval_required, approval_invalid, invalid_transition | 409 |
| budget_exceeded | 402 |
| kill_switch_active, integrity_lock | 423 |
| rate_limited | 429 |
| unavailable | 503 |
| internal | 500 |

Cross-cutting enforcement (`src/api/app.ts`):

- State-changing methods require header `x-orvethen-csrf: 1`, same-origin `Sec-Fetch-Site`, and JSON bodies (size-limited).
- Rate limit per principal: writes 120/min (fail-closed), reads 600/min (fail-open) via D1 buckets.
- When an audit anchor is configured, writes return `423 integrity_lock` if the chain cannot be confirmed.
- `Idempotency-Key` header: required for task creation and run resume (>= 8 chars); replays return the original result.
- Optimistic concurrency uses `tasks.version` / `agent_runs.version`.
- Responses carry a strict CSP (`default-src 'self'`), `nosniff`, `frame-ancestors 'none'`, `no-store` on API.
- Pagination: `GET /audit` uses `beforeSeq` + `limit` (cursor); other collections are small, bounded lists. Generic cursor pagination for all collections is **planned**.

## 5. Route catalogue (actual) and authorization

Authz column = what the server checks (every row also requires authentication, rate limit and CSRF for writes).

| Method + path | Authz | Notes |
|---|---|---|
| GET `/health` | public | liveness only; `{status:"ok"}` |
| GET `/api/v1/dev/personas`, POST `/dev/seed`, POST `/dev/login` | local mode + loopback host only; otherwise `404` | never active when an IdP is configured |
| POST `/api/v1/logout` | session | clears local cookie |
| GET `/me` | authenticated | includes `mode` (`local`\|`production`) |
| GET `/cockpit` | authenticated | only ventures the principal may read |
| GET `/organization`, `/registry` | not `member` | founder/executive/auditor |
| GET `/ventures/:id` | `venture:read` | |
| POST `/ventures` | founder | |
| GET `/ventures/:id/tasks` | `task:read` | |
| POST `/ventures/:id/tasks` | `task:create` | body `ventureId` ignored |
| GET `/tasks/:id` | `task:read` | |
| POST `/tasks/:id/ready`, `/dispatch`, `/cancel` | task venture + policy engine | dispatch evaluates policy; consequential => `awaiting_approval` |
| GET `/ventures/:id/runs` | `task:read` | |
| GET `/principals` | founder | |
| GET `/ventures/:id/grants` | founder | with computed state active/expired/revoked |
| POST `/ventures/:id/grants` | founder | permissions validated against `PERMISSIONS`; expiry must be future |
| POST `/grants/:id/revoke` | founder | |
| GET `/ventures/:id/my-permissions` | authenticated | **display hint only**; server re-authorizes every mutation |
| GET `/ventures/:id/workforce-options` | `workforce:assign` | |
| GET `/ventures/:id/assignments` | `workforce:read` | |
| POST `/tasks/:id/assign`, `/unassign` | `workforce:assign` | eligibility refusal returns `403 policy_denied` with `details.failures` |
| GET `/run-scenarios` | authenticated | fixed catalogue; `live:false` |
| POST `/tasks/:id/runs` | `task:execute` | client sends only a scenario id; provider/tool/prompt/schema are server-side mock |
| GET `/runs/:id` | `task:read` (+ `audit:read` for evidence) | evidence is `null` without `audit:read` |
| POST `/runs/:id/request-approval` | `task:execute` | derived from the persisted pending call; requester is an `agent` actor |
| POST `/runs/:id/resume` | `task:execute` + a founder-approved, unexpired, run-bound approval | `Idempotency-Key` header |
| POST `/runs/:id/cancel` | `task:execute` | |
| GET `/approvals` | founder | |
| POST `/approvals/:id/decision` | founder, human actor | agents/models can never decide |
| GET `/controls`, POST `/controls/pause` | founder | global or venture kill switch |
| GET `/audit` | founder/auditor (all) or `audit:read` per venture | |
| GET `/audit/verify` | founder/auditor | recomputes the hash chain |
| GET `/audit/anchor`, POST `/audit/anchor/publish` | founder/auditor; publish founder only | |
| GET `/ventures/:id/authorize-check` | `venture:read` | |

## 6. Approval contract (implemented in `src/domain/approvals.ts`)

An approval binds: `action_type`, `target_type`/`target_id`, the SHA-256 of the canonical payload (`payload_hash`),
venture, requester, `risk_class`, `autonomy_level`, estimated cost, a one-time `nonce`, and `expires_at`.

- Only a human founder can decide (`requireFounder`); a model/agent actor cannot approve or reject.
- Resuming re-hashes the pending payload; any difference invalidates the approval (`approval_invalid`).
- Approval is consumed exactly once (`approval.consume`, with the idempotency key stored); a second use fails.
- For runs the target is `<run_id>:<tool>`; the approval is raised under an `agent` actor type so the founder is a
  genuinely separate approver.
- Policy levels A0-A4 are evaluated by the deterministic engine (`src/domain/policy.ts`); non-founder consequential
  actions always require approval; A4 is refused.

## 7. Task and run lifecycles (from `TRANSITIONS`)

Task: `draft -> ready -> policy_check -> awaiting_approval | queued -> running -> validating -> in_review -> succeeded`;
failure/cancel edges as coded; `running -> reconciliation_required` for expired leases (never silently retried);
terminal: `succeeded`, `failed`, `cancelled`. `draft -> running` is rejected.

Run (`agent_runs.status`): `queued, running, awaiting_approval, succeeded, failed, cancelled, budget_exceeded,
timed_out, loop_detected, needs_reconciliation`. Bounds: max 8 steps, 4000 tokens, 60 s deadline for the cockpit mock.

## 8. Audit event catalogue (actions actually written)

Hash chain: `hash = SHA-256(prev_hash || canonical(event))`, per-organization monotonic `seq`, UPDATE/DELETE blocked by
triggers, verified by `GET /audit/verify` and anchored by HMAC-signed checkpoints (`audit_anchor_log`).

| Group | Actions |
|---|---|
| Identity / org | `identity.bootstrap_founder`, `department.seed`, `role.create`, `venture.create`, `grant.create`, `grant.revoke`, `shared_service.grant`, `shared_service.revoke`, `delegation.create`, `delegation.revoke`, `access.<permission>` (denials) |
| Controls | `control.pause`, `control.resume`, `control.halt` |
| Tasks | `task.create`, `task.ready`, `task.policy_check`, `task.awaiting_approval`, `task.queued.*`, `task.transition`, `task.dependency`, `task.review`, `task.denied`, `task.failed`, `task.retry_scheduled`, `task.retries_exhausted`, `task.deadline_exceeded`, `task.recovered_stale`, `task.reconciled_*` |
| Gates | `gate.<action_type>` (policy decision per attempted action, e.g. `gate.publish.public`) |
| Approvals | `approval.request`, `approval.approved`, `approval.rejected`, `approval.consume`, `approval.expire` |
| Workforce | `workforce.candidate_register`, `workforce.assign_assignee`, `workforce.assign_reviewer`, `workforce.unassign_assignee`, `workforce.unassign_reviewer`, `workforce.release`, `workforce.retire` |
| Runtime | `prompt.record`, `run.create`, `run.awaiting_approval`, `run.succeeded` (and other terminal run states), `runtime.injection_signal` |
| Registry | `capability.register/enable/disable/kill/unkill/resolve`, `provider.register/enable/evaluate/kill/unkill`, `adapter.register/enable/disable` |
| Anchor | checkpoint rows in `audit_anchor_log` (not `audit_events`) |

## 9. Database rules (implemented)

- Migrations are ordered, additive, and enforced by `test/m8-security.test.ts` (no DROP/DELETE/UPDATE-SET).
- Multi-statement domain writes use one D1 `batch` (`commit()` in `src/domain/atomic.ts`) with `tx_guard` preconditions
  so a failed guard rolls back the entire batch including its audit rows; audit sequence conflicts retry with jitter.
- State transitions use conditional `UPDATE ... WHERE version = ?`.
- No secrets, raw credentials or unbounded transcripts are stored; `agent_steps.content_json` is bounded and hashed.
- KV is not used for uniqueness, balances or authorization.

## 10. Planned, not implemented (kept out of the contract above)

`policies` table (policy rules live in code), `task_assignments`/`workforce_instances` as named in the original draft
(implemented as `assignments`/`agent_instances`), `workflow_runs`, `budget_accounts`/`budget_reservations` (per-run and
per-provider unit counters exist), `artifacts` (R2), `evidence_records`, `tool_invocations` (covered by `agent_steps`),
`evaluations`, `GET /usage`, `GET /providers` (covered by `GET /registry`), generic `Idempotency-Key` on every POST,
ETag-based concurrency, event envelope delivery (events are audit rows; no external event bus).

## 11. Discrepancy register (D3 findings and resolution)

| # | Finding in previous contract | Reality in code | Resolution |
|---|---|---|---|
| 1 | Tables `policies`, `workflow_runs`, `budget_*`, `artifacts`, `evidence_records`, `tool_invocations`, `evaluations` listed as core | Not in any migration | Moved to section 10 as planned; no phantom tables documented as live |
| 2 | `workforce_instances`, `task_assignments` | `agent_instances`, `assignments` | Names corrected; columns documented from migrations |
| 3 | `venture_grants.permission_set` | column `permissions` (JSON array), plus `organization_id`, `granted_by`, `revoked_at` | Corrected |
| 4 | `departments(name, parent_id)` only | adds `code`, `domain_no` | Corrected in schema notes |
| 5 | `/roles`, `/tasks`, `/tasks/:id/execute`, `/providers`, `/usage` routes | Roles via `/organization` + `/registry`; execution is `dispatch` and `/runs`; no `/usage` | Route catalogue replaced with the real one |
| 6 | Cursor pagination "for collections" | Only `/audit` is cursor-paginated | Documented honestly; generic pagination planned |
| 7 | `Idempotency-Key` for all consequential POSTs | Required for task creation and run resume; other writes are naturally conditional (state/version checks) | Documented; code unchanged (safe by state guards, tested in `m9-atomic`) |
| 8 | Event envelope `evt_...` at-least-once consumers | No event bus; audit rows are the event log | Documented in section 10 |
| 9 | Approval "provider/capability/model versions" binding | Binds action, target, payload hash, venture, requester, cost, nonce, expiry | Documented what is bound; provider/model version binding planned |
| 10 | Task lifecycle omitted `in_review`, `reconciliation_required` edges | Present in `TRANSITIONS` | Section 7 regenerated from code |
| 11 | No mention of grant/assign/run routes | Added in M9-D2 | Added to section 5 with tests in `test/m9-routes.test.ts` |
| 12 | Audit append-only "application-level" | Also enforced by DB triggers; plus anchor log | Documented |
| 13 | UI workflows undocumented | Cockpit workflows: grants, assign/unassign, start/approve/resume run | Mapped in section 5; browser smoke `scripts/browser-smoke.mjs` covers them |

No code change was required to resolve D3: the findings were documentation drift. The one code-adjacent change made
during D3 is the demo seed (`src/domain/demo-seed.ts`), which now includes a publish-capable role and agent so the
approval/resume workflow can be demonstrated end-to-end with synthetic data.
