# Genspark Milestone Prompts — ORVETHEN OPC Agentic OS

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

Use these prompts after the Master Execution Prompt has been supplied and Genspark has inspected the repository. One milestone per task. Do not combine multiple milestones into one giant request.

## Prompt 0 — M0 repository recovery and harness

You are authorized to execute M0 only. Reconfirm repository, branch, HEAD SHA and working tree. Inspect existing files before editing. Establish the smallest reproducible developer harness compatible with the existing repository: documented setup, package scripts, lint, typecheck, tests, build, environment schema and safe example config. Preserve the existing stack. Do not create CI/CD, Cloudflare resources, secrets or production changes. Use test-driven development for behavior. Run all applicable checks, inspect the diff, commit and push to the approved working branch, then verify the remote SHA. If the repo is docs-only and the architecture does not determine a safe stack, propose one small ADR and a minimal scaffold plan rather than generating a broad app without evidence.

## Prompt 1 — M1 founder, organization and tenant control plane

Execute M1 only after M0 is verified. Implement organization/founder identity, venture registry, memberships, shared-service grants, departments, role contracts, competencies and dynamic workforce-instance records. Every tenant-scoped query and mutation must enforce venture scope in deterministic server-side code. Add tests proving allowed same-venture access, denied cross-venture access, revoked grants, missing tenant context and founder authority boundaries. Use synthetic fixtures only. Do not integrate live identity providers unless already configured and approved; do not invent credentials. Run checks, review the diff, commit/push and verify.

## Prompt 2 — M2 policy, approval, autonomy and audit

Execute M2 only after M1 tenant isolation is proven. Implement default-deny policy decisions, A0–A4 autonomy, action risk classification, approval requests bound to exact payload hashes, expiry, replay prevention, audit events, evidence references and global/venture pause controls. Policy enforcement must not rely on model prompts. Add tests for default deny, unauthorized roles, cross-venture action, approval expiry, replay, changed payload, kill switch, audit completeness and error paths. No real external action may execute. Use synthetic actions and a fake adapter. Run checks, review, commit/push and verify.

## Prompt 3 — M3 task and workflow engine

Implement task lifecycle, dependencies, assignment, retries, cancellation, deadlines, idempotency and human review states. Use deterministic state machines first. Add durable Cloudflare Workflows/Queues only if the repo and current platform support them and there is a clear durability need. Keep local tests independent of live Cloudflare accounts. Test duplicate delivery, retry exhaustion, cancellation, unknown outcomes, partial failures and recovery. No production resources.

## Prompt 4 — M4 organization and workforce runtime

Implement role-to-capability matching and dynamic agent-instance lifecycle. Do not spawn a permanent agent for every role. Each instance must have an explicit mandate, inputs, outputs, competency requirements, allowed tools/data, autonomy ceiling, cost ceiling, KPIs, evidence requirements and stop/escalation rules. Separate preparation from independent review for consequential tasks. Test incompatible role combination, insufficient competence, permission mismatch, unavailable capacity and retirement/reuse.

## Prompt 5 — M5 model, tool and bounded agent runtime

Implement provider-neutral model/tool interfaces, structured input/output contracts, prompt/version records, policy-checked tool broker, bounded run state, max steps, deadline, token/credit budget, stop conditions, retries and resumability. Default to deterministic workflows and bounded LLM functions. Permit a single-agent loop only when dynamic tool/step selection is materially necessary. Multi-agent only with genuinely distinct mandates/permissions and independently testable outputs. All model/provider calls remain mocked or disabled until explicitly approved. Test prompt injection, malformed output, timeout, cost ceiling, denied tool, cancellation and recovery.

## Prompt 6 — M6 multi-venture operating cockpit

Implement portfolio and venture workspace views with explicit venture context. Shared central leadership/workforce may serve multiple ventures only through auditable grants. Keep venture identity, records, budgets, strategy and data separate. Build consolidated views using authorized aggregate data only. Add UI and API tests for tenant isolation, access revocation, empty states, errors and role-based visibility. Use synthetic ventures only.

## Prompt 7 — M7 capability and provider adapters

Implement provider-neutral capability contracts, provider registry, enablement states, data classifications, cost/quota/region/terms metadata, kill switches, test doubles and adapter contract tests. Do not activate or call any real provider. Add provider adapters only when the owner has approved the exact provider, scope, account, data handling and cost. No paid fallback.

## Prompt 8 — M8 security hardening and founder acceptance

Perform an evidence-based audit: authentication/authorization, tenant isolation, IDOR, privilege escalation, secrets, input validation, injection boundaries, approval integrity, audit completeness, migrations, backups, rate limits, error handling, accessibility and recovery. Run automated checks and report coverage gaps. Fix only in-scope issues. Do not deploy or publish. Produce a founder acceptance report with GO / CONDITIONAL / NO-GO and evidence for each critical control.

## Prompt for independent review

Review the exact commit/diff and test outputs for the completed milestone. Do not edit code. Look for architecture drift, missing tests, insecure tenant scoping, privilege escalation, unsafe migrations, prompt injection, unbounded agent loops, unapproved external calls, secret exposure, paid dependencies, CI/CD additions and claims unsupported by evidence. Return findings ranked Critical/High/Medium/Low with file paths and line references, plus a GO / CONDITIONAL / NO-GO verdict. A successful build alone is not sufficient evidence.
