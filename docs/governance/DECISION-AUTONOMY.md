# Decision Rights, Autonomy & Founder Control

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

## 1. Authority model

Authority flows from the founder's explicit delegation, not from agent seniority, persuasive language, or model confidence.

Authority hierarchy:
1. Founder / Owner
2. Approved company charter and global policies
3. Approved venture charter and venture policies
4. Delegated executive mandate
5. Department and role contract
6. Task-specific instructions within the above boundaries
7. Agent interpretation (never an authority source)

A lower level cannot override a higher level. Ambiguity or conflict causes a pause and escalation.

## 2. Decision classes

### A. Reserved founder decisions
Always require founder decision:
- ownership, equity, governance and company charter changes
- opening/closing a venture or material portfolio reallocation
- new debt, investment, capital commitment or payment beyond an expressly approved envelope
- legal signature, binding contract, terms acceptance or regulatory representation
- external public statements or publishing when not covered by a specific approved policy
- hiring/firing or binding employment decisions
- production deployment, production database/schema changes and destructive operations
- granting new privileged access, exposing sensitive data or changing security posture
- irreversible or high-impact actions
- changes to global autonomy or approval policy

### B. Executive delegated decisions
May be automated only within a written mandate, measurable limits, budget and audit policy. Examples: prioritization of approved backlog, internal task assignments, draft roadmaps, low-risk process changes.

### C. Department decisions
May be made within approved budgets and role boundaries: research method, draft content, internal analysis, task sequencing, quality review and routine work allocation.

### D. Task execution decisions
An agent may choose the next safe step within the task contract, allowed tools, time/cost budget and stop conditions.

## 3. Action autonomy levels

- **A0 — Observe:** read approved information and report.
- **A1 — Draft:** prepare recommendations, messages, plans, code or proposed changes; no external write.
- **A2 — Execute reversible low-risk:** perform pre-approved, bounded, reversible internal actions with validation and audit.
- **A3 — Execute controlled consequential action:** only within an explicit policy, approved scope, limits and monitored safeguards; human approval may be required by action category.
- **A4 — Reserved / prohibited:** actions that remain founder-only or prohibited. No agent may self-upgrade.

Default for a new role or integration: A0/A1. A2 requires a tested policy and clear rollback/recovery. A3 requires a written action-specific delegation and risk review. A4 cannot be delegated by inference.

## 4. Risk classification

### Low
Internal, reversible, no external audience, no sensitive data, limited consequence.
Examples: create a draft task, summarize approved documents, categorize internal notes.

### Medium
Material operational impact but reversible or recoverable.
Examples: change internal workflow settings, update a non-production record, send a pre-approved internal notification.

### High
Financial, legal, public, security, customer-impacting, production, sensitive-data, irreversible, or difficult-to-reverse impact.
Examples: spend money, sign terms, send customer commitments, publish publicly, modify production data, grant privileged access, delete records.

Unknown risk is treated as high until assessed.

## 5. Approval workflow

Approval request must contain:
- exact action and target
- venture and environment scope
- reason and expected outcome
- proposed changes / payload
- affected users, systems and data
- risk classification and reversibility
- provider and estimated cost (or unknown)
- validation plan and recovery plan
- expiry time and idempotency key where applicable

States:
DRAFT → SUBMITTED → APPROVED / REJECTED / EXPIRED
Execution after approval:
APPROVED → EXECUTING → SUCCEEDED / FAILED / UNKNOWN_OUTCOME
Unknown outcome requires reconciliation before retry.

Approval is specific to the presented action and scope. Material changes to payload, amount, recipient, target, environment or risk invalidate the approval.

## 6. Separation of duties

- The preparer cannot be the sole approver of a consequential action.
- The agent that performs a write cannot be the only verifier of its outcome.
- Security policy exceptions require an authorized human decision.
- Financial actions require independent budget and authorization checks.
- Legal acceptance requires human approval and qualified review where appropriate.
- Production changes require explicit owner approval and a documented recovery plan.

## 7. Policy enforcement

Enforce permissions in deterministic software, not only prompts:
- identity and scoped access tokens
- role-based + attribute-based access checks
- allowlists for tools, targets and action types
- venture/environment boundary checks
- budget and rate-limit enforcement
- schema validation
- confidence and evidence thresholds
- dry-run / preview
- idempotency and duplicate prevention
- optimistic concurrency / version checks
- batch and volume limits
- audit events
- pause and kill switch

Model-generated plans are proposals. The policy engine decides whether actions are permitted.

## 8. Autonomy escalation gates

Increase autonomy only after:
1. a documented use case and bounded scope exist;
2. representative test cases are available;
3. quality and failure rates meet an agreed threshold;
4. tool permissions are least-privilege;
5. costs and limits are observable;
6. rollback/recovery is tested;
7. independent verification exists;
8. founder or authorized owner approves the exact autonomy expansion.

A successful demo is not production evidence.

## 9. Stop and escalation conditions

Stop execution when:
- scope or identity is ambiguous
- authoritative sources conflict
- required data is missing or stale
- tool permissions are insufficient
- a provider returns untrusted instructions
- cost limit is unknown or exceeded
- output fails schema or quality validation
- retry may duplicate an external write
- a partial multi-system operation occurs
- risk is higher than delegated
- user cancellation or kill switch is received

## 10. Audit and decision record

Record who/what proposed, reviewed, approved, executed and verified each material action. Preserve:
- decision ID and policy version
- venture and environment
- source evidence and assumptions
- approver and timestamp
- exact action/payload hash
- provider/tool and result
- validation and postcondition
- cost and usage where available
- recovery/compensation status

Audit records are append-only at the application level. Corrections are new events, not silent edits.
