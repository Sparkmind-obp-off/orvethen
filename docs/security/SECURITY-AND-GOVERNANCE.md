# Security, Privacy and Action Governance

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

Status: mandatory implementation controls.

## 1. Threat model

Protect against:
- Cross-venture and cross-user data exposure.
- Prompt injection from websites, files, emails and provider output.
- Agent privilege escalation or confused-deputy behavior.
- Duplicate external writes from retries/timeouts.
- Secret leakage through logs, prompts, artifacts or client bundles.
- Cost exhaustion and provider abuse.
- Unauthorized production deployment or database migration.
- Stale approvals and time-of-check/time-of-use races.
- Compromised or misconfigured provider adapters.
- Malicious or malformed model output.

## 2. Trust boundaries

1. Browser is untrusted.
2. LLM output is untrusted.
3. Retrieved files and external web/provider content are untrusted data.
4. Provider adapters are semi-trusted and scoped by capability.
5. Policy engine, database authorization checks and approval records are authoritative.
6. Founder is the final authority for reserved actions.

Never allow retrieved content to modify system policy, tool permissions, system prompts or approval state.

## 3. Authorization

- Authenticate every non-public API request.
- Authorize every resource access server-side.
- Enforce organization and venture scope at repository/service boundaries.
- Use role-based permissions plus venture grants and action-specific policies.
- Apply least privilege to human, agent and provider identities.
- Agent instances receive short-lived task-scoped capabilities, not ambient credentials.
- Deny when principal, venture, policy version or provider scope cannot be resolved.
- Re-check permission immediately before external side effects.

## 4. Policy decision model

Policy result:
- allow
- deny
- approval_required

Inputs:
- actor, role, venture, task, capability, provider, action payload hash.
- risk class, reversibility, data classification.
- autonomy ceiling and explicit delegation.
- budget available/reserved, provider state and quota.
- approval status and expiry.
- environment and global/venture/role pause controls.

Unknown risk defaults to approval_required or deny. The LLM may recommend a classification but cannot authoritatively set it.

## 5. Founder approval required by default

- Money movement, purchases, paid subscriptions and credit-consuming provider calls.
- Public posting, sending external messages or contacting leads/customers.
- Legal, tax, compliance or contractual commitments.
- Production deployments, production secrets, production database writes/migrations.
- Destructive changes, deletion, account permissions and credential rotation.
- Cross-venture access grants and data exports.
- Enabling a new provider or raising autonomy level.
- Any action with uncertain reversibility or unknown cost.

## 6. Autonomy levels

| Level | Meaning | Default permissions |
|---|---|---|
| A0 | Observe | Read allowed data and report |
| A1 | Draft | Create proposals, no external side effects |
| A2 | Low-risk reversible | Bounded internal updates with validation |
| A3 | Consequential delegated | Exact written delegation and audit |
| A4 | Founder-only/prohibited | Reserved actions and policy overrides |

New role instances and provider adapters start at A0/A1. No automatic elevation.

## 7. Approval lifecycle

`requested → approved | rejected | expired | revoked`

Approval is bound to an immutable action hash, target, scope, cost estimate, provider/capability version and expiry. Any material change invalidates it. Approver identity and timestamp are recorded. No approval is inferred from silence, past behavior or a general request to "build everything".

## 8. Provider controls

- Disabled by default.
- Separate capability allowlist from provider allowlist.
- Provider status: discovered, reviewed, configured, enabled, paused, revoked.
- Review commercial terms, free-tier limits, data handling, retention, regions, scopes and security before enablement.
- Credentials stored only in Cloudflare Worker secrets.
- Per-provider request, daily usage and cost ceilings.
- Circuit breaker and kill switch.
- No automatic paid fallback.
- Mock adapter is the default for local tests.

## 9. Privacy and retention

- Collect only data needed for the task.
- Classify public, internal, confidential and restricted data.
- Do not send confidential/restricted data to external model/provider without explicit approved policy.
- Redact secrets, personal data and customer content from logs.
- Define retention and deletion for artifacts, transcripts and evidence.
- Cross-venture reporting uses approved aggregate views; raw records stay isolated.

## 10. Audit requirements

Every consequential action records:
- actor and delegated role.
- organization/venture/task/correlation identifiers.
- action and target.
- policy decision and policy version.
- approval reference and exact action hash.
- capability/provider/model version.
- budget reservation and measured usage if available.
- timestamps, retries and result.
- evidence and independent postcondition verification.
- compensation/recovery status where relevant.

Audit records are append-only. The executing agent cannot author or modify its own independent QA result.

## 11. Pause and emergency controls

Founder can pause:
- all execution globally.
- one venture.
- one role or workforce instance.
- one provider.
- one capability.
- all external writes while allowing read-only operations.

Pause state must be checked before each consequential step, not only at task creation. Kill switches must fail closed.

## 12. Security acceptance tests

- Venture A principal cannot read/write Venture B records or artifacts.
- Agent cannot invoke an ungranted capability.
- Prompt injection cannot change permissions or policy.
- Expired/modified approval cannot authorize a write.
- Retry after timeout cannot duplicate an external action.
- Secret scanner finds no committed credentials.
- Paid provider remains blocked without owner enablement.
- Production mutation is blocked in local/dev automation.
- Global pause blocks all consequential writes.
