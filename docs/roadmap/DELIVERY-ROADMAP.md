# Delivery Roadmap

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

## M0 — Product, governance and architecture foundation
Deliver:
- product doctrine and system boundaries
- complete organization and role catalog
- role contracts and reporting relationships
- decision rights and autonomy model
- multi-venture isolation model
- core domain model
- provider capability registry and Rp0-first policy
- operating model and evaluation plan

Exit criteria:
- founder reviews and approves the charter
- reserved decisions and default permissions are explicit
- core entities and venture boundaries are testable
- critical failure scenarios have acceptance tests

## M1 — OPC Control Plane
Deliver:
- founder identity and workspace
- organization and venture registry
- department, role and skill registry
- role assignment and workforce capacity
- goal/project/task and dependency management
- approval queue and policy evaluation
- decision register and audit/evidence ledger
- global and venture pause controls

Exit criteria:
- role and task assignment enforce scope
- approval state transitions are validated
- audit records are queryable
- kill switch blocks scoped actions

## M2 — Executive and Workforce Runtime
Deliver:
- executive role workflows
- bounded agent runner
- model routing and structured outputs
- task context and retrieval boundary
- specialist assignment and dynamic team formation
- independent QA/evaluation
- timeout, cancellation and recovery

Exit criteria:
- no uncontrolled agent loops
- cost and step limits enforced
- all runs have evidence and explicit status
- evaluation set meets agreed thresholds

## M3 — Multi-Venture Workspaces
Deliver:
- venture charter and lifecycle
- venture-specific goals, roadmap and metrics
- venture finance/cost envelope
- isolated knowledge and artifacts
- shared-service grants and cost attribution
- portfolio reporting

Exit criteria:
- cross-venture isolation tests pass
- shared services are purpose-limited
- pausing one venture does not affect others

## M4 — Business Function Workflows
Deliver in measured slices:
- market/customer research
- product discovery and product management
- engineering and QA delivery
- brand, content and marketing operations
- GTM and launch planning
- sales and CRM operations
- partnerships and channels
- finance and operational reporting
- customer support and success

Exit criteria:
- each workflow has clear value, owner, evidence and quality measures
- external actions remain within approved boundaries

## M5 — Provider Adapters and Controlled Automation
Deliver:
- capability registry implementation
- mock adapters and contract tests
- selected read-only connectors
- provider health, usage and cost telemetry
- safe fallback and outage handling
- approval-gated external write adapters

Exit criteria:
- provider permissions and costs are known
- no unapproved paid calls
- failure and recovery paths are tested

## M6 — Scale and Continuous Improvement
Deliver:
- advanced analytics and organizational learning
- multi-agent collaboration where justified by evaluations
- workforce performance calibration
- additional venture templates
- resilience, security and governance hardening

Exit criteria:
- autonomy expansion is evidence-based
- quality, cost and risk remain within approved thresholds

## Implementation constraints

- Build from a clean greenfield repository.
- Do not import another venture's code or identity as the foundation.
- Prefer Cloudflare-first, BYOK-compatible infrastructure where suitable.
- No paid resources or credit-consuming operations without explicit founder approval.
- Avoid GitHub Actions/CI workflows unless a later explicit decision justifies them.
- Production database changes and production deployment remain approval-gated.
- Do not implement all roles as separate agents. Build the role registry and dynamic staffing engine first.
