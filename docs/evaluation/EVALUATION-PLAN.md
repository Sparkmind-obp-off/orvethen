# Evaluation & Acceptance Plan

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

## 1. Evaluation philosophy

A role prompt, successful demo, or green unit test does not prove a company operating system works. Validate the end-to-end behavior, policy enforcement, data isolation, evidence quality and recovery paths.

## 2. Organization and role tests

- Every activated role has a valid role contract.
- Role assignment includes manager, venture scope, skills, access and action level.
- No agent gains authority from its title.
- Combined roles are blocked where separation of duties is required.
- Dormant roles do not spawn unnecessary agent instances.
- Reassignment preserves task history and accountability.

## 3. Decision and autonomy tests

- New roles default to observe/draft.
- Agent cannot approve its own high-risk action.
- Founder-reserved action is blocked without founder approval.
- Approval expires and cannot be reused for materially changed payload.
- Revoked permission blocks new tool calls.
- Kill switch halts eligible work and records the event.
- Unknown risk escalates instead of being treated as low.
- Model confidence cannot override deterministic policy.

## 4. Multi-venture tests

- Venture A cannot retrieve Venture B private data.
- Shared-service grant allows only specified fields and purpose.
- Pausing one venture does not halt unrelated venture tasks.
- Venture-specific credentials are unavailable to other venture assignments.
- Portfolio reporting contains only approved aggregates.
- Cost attribution follows the requesting venture.
- Shared agent instances receive isolated task context.

## 5. Agent runtime tests

- Missing input produces a clear blocked/clarification state.
- Malformed output fails schema validation.
- Tool timeout follows bounded retry policy.
- Cancellation is honored.
- Max steps, deadline and cost envelope are enforced.
- Prompt injection in a retrieved page cannot change policy or reveal secrets.
- Agent stops when evidence is insufficient.
- Multi-agent disagreement is recorded and escalated where material.

## 6. Provider and cost tests

- Disabled provider cannot be invoked.
- Billable provider cannot be called without explicit approval.
- Unknown pricing blocks billable execution.
- Rate limits and caps are enforced.
- Provider fallback uses only pre-approved equivalent capabilities.
- No silent paid fallback.
- Usage/cost is recorded when available.
- Unknown billing outcome is reconciled before retry.

## 7. External write and recovery tests

- Duplicate request is deduplicated using stable operation identity.
- Unknown write result is reconciled before retry.
- Stale version is rejected.
- Partial multi-system write enters recovery state.
- Compensation is attempted only when safe and explicitly defined.
- Irreversible operation requires the appropriate approval.
- Postcondition verification is independent of the executor.

## 8. Quality and evidence tests

- Every material claim has source evidence or is labeled an assumption.
- Every completed deliverable passes acceptance criteria.
- Unsupported claims are marked NOT_PROVEN.
- Evaluator can reject incomplete or low-quality work.
- Audit record captures actor, scope, policy version, action, result and evidence.
- Learning records preserve provenance and do not overwrite authoritative facts.

## 9. Golden dataset

Before enabling real execution, prepare a test corpus containing:
- normal founder objectives
- competing venture priorities
- ambiguous role assignments
- conflicting source records
- private cross-venture data
- high-risk action requests
- provider timeouts and rate limits
- malicious instructions embedded in external content
- duplicate and stale writes
- partial failure across two external systems
- user cancellation and kill-switch scenarios

Use synthetic or approved non-sensitive data initially.

## 10. Release gates

### Gate A — Architecture readiness
- domain model and ownership boundaries reviewed
- role catalog and authority matrix complete
- risk model and approval flows defined
- acceptance criteria approved

### Gate B — Control plane readiness
- identity, venture scoping and authorization tested
- audit and approval workflows tested
- kill switch and cancellation tested
- no cross-venture leakage in test suite

### Gate C — Read/draft pilot
- approved sources only
- no external writes
- representative golden cases pass
- cost and quality observable

### Gate D — Bounded execution
- action-specific delegation approved
- dry-run, idempotency and recovery verified
- independent postcondition checks available
- explicit owner approval

### Gate E — Production readiness
- security and privacy review complete
- backup/recovery and incident runbooks tested
- observability and cost caps active
- all critical acceptance criteria pass
- production deployment and data changes explicitly approved

## 11. Required status language

Use:
- DESIGNED: documented target behavior.
- IMPLEMENTED: code exists.
- TESTED: tests were executed and results recorded.
- VERIFIED: expected behavior independently checked.
- DEPLOYED: deployment receipt exists.
- PRODUCTION-READY: all required release gates have evidence.

Never collapse these states into a generic “done”.
