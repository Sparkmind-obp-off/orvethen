# Multi-Venture Operating Model

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

## 1. Core design

One OPC is the shared orchestration center for multiple ventures. Ventures are independent business contexts managed by the same founder-controlled operating system.

The OPC owns shared governance, organizational intelligence, workforce registry, capability registry, common operating standards, portfolio oversight and shared services.

Each venture owns its own identity, mission, market, products, customers, strategy, roadmap, budgets, financial records, metrics, risks, decisions and operating history.

## 2. Venture lifecycle

PROPOSED → DISCOVERY → VALIDATION → ACTIVE → PAUSED → WINDING_DOWN → ARCHIVED

Transitions require an authorized decision. A venture can be paused without deleting its data. Archived ventures remain read-only unless explicitly reactivated.

## 3. Venture charter

Every venture must have:
- venture_id and legal/operating name (when established)
- independent brand and identity
- mission, target customer and market
- business model and value proposition
- product/service portfolio
- goals, OKRs and success metrics
- strategy and roadmap
- budget and cost envelope
- customer and partner data scope
- active roles and accountable venture owner
- risk register and approval policy
- provider and integration permissions
- lifecycle status and review cadence

Unconfirmed facts remain hypotheses, not canonical company data.

## 4. Isolation boundaries

Venture-scoped objects include tasks, documents, customers, leads, financial records, campaigns, product roadmaps, decisions, agent runs, provider credentials, artifacts and metrics.

Rules:
- Every venture-scoped record carries venture_id.
- Access checks require a matching venture assignment and capability.
- Search/retrieval defaults to the current venture only.
- Cross-venture access requires an explicit shared-service grant and purpose.
- No agent may use another venture's customer list, pricing, financials or strategy by default.
- Global executive summaries expose only approved aggregate metrics.
- Secrets and credentials are scoped to a venture or explicitly shared central service.
- A provider's shared account does not imply shared data permission.

## 5. Shared services

Central OPC can provide:
- executive leadership and chief of staff
- research and market intelligence
- engineering and platform capabilities
- finance operations and reporting
- security, privacy, legal issue spotting and compliance coordination
- procurement/vendor management
- GTM, creative and analytics support
- customer operations infrastructure

Each shared-service task must record:
- requesting venture
- service owner
- permitted data fields
- purpose and expected output
- cost allocation
- retention policy
- whether the output may be reused by other ventures

## 6. Resource allocation

Portfolio allocation considers:
- founder-approved priority
- venture stage and evidence of demand
- expected value and time-to-learning
- cost and available capacity
- risk and dependencies
- shared-service load
- opportunity cost across ventures

The AI CEO may recommend allocation and execute only within an approved envelope. Founder approval is required for material capital reallocation.

## 7. Venture team composition

Each active venture receives an accountable Venture GM or owner. Depending on stage, form a compact team:
- Venture GM
- Product Manager
- Research / Customer Discovery
- Engineering / Delivery
- GTM / Marketing
- Sales / Partnerships
- Customer Success / Support
- Finance / Risk shared reviewer

One worker may cover compatible responsibilities at low scale. Separate roles when independent review, specialized skill, conflict of interest, or workload requires it.

## 8. Portfolio reporting

Central portfolio dashboard should show:
- stage and health
- founder-approved objectives
- validated customer/problem evidence
- product and delivery progress
- pipeline and revenue where real
- cash/cost/budget status
- risk and compliance flags
- dependencies and shared resource usage
- next decision and accountable owner

Never combine venture financials or customer data into one undifferentiated dataset.

## 9. Cross-venture collaboration

Permitted examples:
- reuse generic SOPs and non-confidential templates
- share approved public market research
- allocate a shared engineer to two ventures with separate workspaces
- share a centrally licensed capability only where license terms permit

Prohibited by default:
- copying customer or lead data across ventures
- exposing one venture's pricing or strategy to another
- using venture-specific credentials outside scope
- merging accounts, analytics or financial ledgers
- treating a shared agent's conversation history as permission to retrieve another venture's context

## 10. Multi-venture acceptance tests

- Venture A agent cannot retrieve Venture B private customer records.
- A global executive can see only approved aggregate information.
- Shared specialist assignment is logged and scoped.
- Cost allocation is attributed to the requesting venture.
- Pausing one venture does not pause unrelated ventures.
- A venture's kill switch blocks its external actions without disabling central audit.
- Archived venture data remains protected and recoverable according to retention policy.
