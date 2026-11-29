# ORVETHEN

**The Operating Intelligence Behind Multiple Ventures.**

**ORVETHEN OPC Agentic OS** is a founder-governed, multi-venture Agentic Company Operating System.

ORVETHEN is the master brand. “OPC Agentic OS” is the flagship product and category descriptor. The product is a greenfield operating system for building and operating multiple ventures through a governed AI-enabled organization: executive leadership, departments, professional roles, dynamic teams, workflows, business intelligence and a multi-agent workforce.

It is not a bundle of project-specific automations, a chatbot or a fixed collection of always-on agents. It is the shared operating center through which a founder can direct a portfolio of independent ventures while preserving each venture's identity, strategy, data, finances, permissions and accountability.

## Product doctrine

1. **Founder sovereignty:** the human founder remains the ultimate owner and authority. AI Co-Founder is a strategic partner role, not a legal co-owner.
2. **Company-first architecture:** model a real operating company—mandates, departments, jobs, decisions, controls and measurable outcomes—not just agent personas.
3. **Multi-venture by design:** one OPC coordinates many ventures; each venture has isolated business context and explicit shared-service boundaries.
4. **Least autonomy sufficient:** use deterministic software and bounded workflows before autonomous loops. Use multi-agent collaboration only when roles have genuinely distinct mandates, knowledge, permissions or independently verifiable outputs.
5. **Dynamic workforce:** roles are persistent organizational contracts; agent instances and teams are created on demand and retired or reused as work changes.
6. **Evidence before claims:** distinguish proposed, drafted, executed and independently verified work.
7. **Human approval for consequential actions:** money movement, purchases, external commitments, public publishing, legal acceptance, destructive operations, production changes and other high-impact actions require explicit approval unless a separately approved policy says otherwise.
8. **Rp0-first provider policy:** prefer free/local/open-source/BYOK capabilities. No paid plan, prepaid credit, paid actor or billable provider call without explicit founder approval.
9. **Provider independence:** business capabilities are defined independently of vendors. Providers are replaceable adapters, not architectural dependencies.
10. **Independent identity:** ORVETHEN has its own product identity, architecture and operating doctrine. Existing ventures may later be onboarded as isolated tenants; they do not define ORVETHEN's identity or core architecture.

## Organization and operating layers

1. Founder & Governance
2. Executive Leadership
3. Corporate Strategy & Venture Portfolio
4. Functional Departments
5. Department and Delivery Management
6. Professional Workforce & Specialist Roles
7. Agent Runtime, Models, Tools & Provider Adapters
8. Control Plane: policy, permissions, approvals, audit, evaluation, recovery and learning

## Canonical documentation

- [Brand identity and naming system](docs/brand/BRAND-IDENTITY.md)
- [System architecture](docs/architecture/OPC-ARCHITECTURE.md)
- [Technical architecture](docs/architecture/TECHNICAL-ARCHITECTURE.md)
- [Organization and workforce](docs/organization/ORGANIZATION-WORKFORCE.md)
- [Role catalog](docs/organization/ROLE-CATALOG.md)
- [Decision and autonomy model](docs/governance/DECISION-AUTONOMY.md)
- [Security and governance](docs/security/SECURITY-AND-GOVERNANCE.md)
- [Multi-venture model](docs/platform/MULTI-VENTURE.md)
- [Cloudflare reference architecture](docs/platform/CLOUDFLARE-REFERENCE-ARCHITECTURE.md)
- [Provider capability registry](docs/integrations/PROVIDER-CAPABILITIES.md)
- [Operating model](docs/operations/OPERATING-MODEL.md)
- [Build execution plan](docs/operations/BUILD-EXECUTION-PLAN.md)
- [Evaluation plan](docs/evaluation/EVALUATION-PLAN.md)
- [Delivery roadmap](docs/roadmap/DELIVERY-ROADMAP.md)
- [Genspark execution workflow](docs/execution/GENSPARK-CODE-SETUP-AND-WORKFLOW.md)
- [Genspark master system prompt](docs/execution/GENSPARK-MASTER-SYSTEM-PROMPT.md)
- [Genspark one-shot master system & execution prompt](docs/execution/ORVETHEN-ONE-SHOT-MASTER-PROMPT.md)
- [Production readiness, GitHub push & Cloudflare deployment prompt](docs/execution/ORVETHEN-PRODUCTION-READINESS-AND-DEPLOYMENT-PROMPT.md)
- [Genspark master execution prompt](docs/execution/GENSPARK-MASTER-EXECUTION-PROMPT.md)
- [Genspark milestone prompts](docs/execution/GENSPARK-MILESTONE-PROMPTS.md)
- [Model selection and credit policy](docs/execution/MODEL-SELECTION-AND-CREDIT-POLICY.md)
- [Manus execution brief](MANUS-EXECUTION-BRIEF.md)

## Status

**Stage: M0-M9 implemented and tested locally (re-verified 2026-11-29: 320/320 tests, 14/14 browser smoke, production dry-run bundle OK); NOT deployed. Cloudflare Access app for `orvethen.biz.id` created deny-all. Production deployment is BLOCKED on founder inputs (D1 slot, founder email, audit-anchor decision) - see the [readiness checklist](docs/operations/PRODUCTION-READINESS-CHECKLIST.md).**

- Control plane, deterministic policy, payload-bound approvals, hash-chained audit, task engine, workforce, bounded runtime (mock providers only), capability registry, cockpit UI.
- M9: Cloudflare Access identity (fail-closed), D1 rate limiter, audit anchor + integrity guard, atomic D1 writes, cockpit workflows (grant/revoke, assign/unassign, start mock run, approve and resume), reconciled data contracts.
- Quality gates: `npm run check`, `npm audit` (0 vulnerabilities), browser smoke `node scripts/browser-smoke.mjs` (needs a running local Worker and `playwright-core`).
- Docs: [Implementation status](docs/operations/IMPLEMENTATION-STATUS.md), [Production readiness checklist](docs/operations/PRODUCTION-READINESS-CHECKLIST.md), [Deployment runbook](docs/operations/DEPLOYMENT-RUNBOOK.md), [ADR-0002](docs/adr/0002-deployment-architecture.md), [M9 security review](docs/security/M9-SECURITY-REVIEW.md), [Data contracts](docs/data/DOMAIN-DATA-CONTRACTS.md).
- Target: `https://orvethen.biz.id` (Cloudflare Worker + Static Assets + D1 behind Cloudflare Access). Not live.

## Initial delivery sequence

- **M0 — Product and governance foundation:** product brief, system boundaries, domain model, organization catalog, role contracts, decision rights, autonomy policy, threat model and acceptance criteria.
- **M1 — ORVETHEN control plane:** founder workspace, organization/venture registry, role and capability registry, task orchestration, approval queue, audit trail and evidence ledger.
- **M2 — Executive and workforce runtime:** bounded executive workflows, role assignment, agent lifecycle, context isolation, evaluation and recovery.
- **M3 — Venture operating workspaces:** independent venture goals, plans, products, customers, budgets, metrics and shared-service allocation.
- **M4 — Business execution capabilities:** research, product, engineering, GTM, sales, marketing, finance, operations, customer success and partner workflows.
- **M5 — Controlled integrations and scale:** provider adapters, observability, cost controls, resilience, security hardening and measured autonomy expansion.

Each milestone must be verified against explicit acceptance criteria. No production deployment, paid service, external commitment or irreversible action is implied by this roadmap.

## Repository principles

- Cloudflare-first and BYOK-compatible where practical.
- No paid resources by default.
- No GitHub Actions or CI/CD workflow unless explicitly justified and approved.
- Manual, reviewable deployment path.
- Production data changes require explicit founder approval.
- Secrets never enter source control.

## Local development (M0)

Requirements: Node >= 22.13 (uses built-in `node:sqlite` for tests). No Cloudflare account needed.

```bash
npm install
cp .dev.vars.example .dev.vars   # local-only placeholders, never commit real secrets
npm run check                    # lint + typecheck + tests + web build
```

Scripts: `lint`, `typecheck`, `test`, `build:web`, `check`, `db:migrate:local`, `dev:local` (local wrangler emulation only; no deploy).
Architecture decisions: [docs/adr](docs/adr). Implementation status is tracked in [docs/operations/IMPLEMENTATION-STATUS.md](docs/operations/IMPLEMENTATION-STATUS.md).
