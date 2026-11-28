# Core Domain Model & Data Boundaries

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

## 1. Modeling rules

- Every entity has a stable opaque identifier; never use a display name as identity.
- Every record has created_at, updated_at, lifecycle status and provenance.
- Every mutable record has a version for optimistic concurrency.
- Venture-specific data carries venture_id.
- Global data is explicitly marked global and must not contain unapproved venture-private details.
- Relationships are explicit; agents may not invent IDs or silently resolve ambiguous entities.
- Deletion is governed by retention policy and approval; archival is preferred where appropriate.

## 2. Main entity groups

### Identity and organization
- Founder
- User
- Organization
- OrganizationMembership
- Department
- RoleDefinition
- RoleAssignment
- WorkforceMember
- Skill
- CompetencyAssessment
- ReportingRelationship

### Venture portfolio
- Venture
- VentureCharter
- VentureMembership
- VenturePolicy
- Portfolio
- PortfolioAllocation
- SharedServiceGrant

### Planning and delivery
- Goal
- Objective
- KeyResult
- Strategy
- Program
- Project
- Task
- TaskDependency
- WorkAssignment
- Milestone
- Deliverable

### Agentic runtime
- AgentDefinition
- AgentInstance
- AgentRun
- ModelProvider
- ModelRoute
- ToolDefinition
- ToolGrant
- CapabilityDefinition
- CapabilityInvocation
- ProviderAccount
- UsageRecord

### Governance and risk
- Policy
- Permission
- ApprovalRequest
- ApprovalDecision
- DecisionRecord
- Risk
- Control
- Exception
- AuditEvent
- Incident
- KillSwitchState

### Knowledge and evidence
- KnowledgeRecord
- SourceReference
- Artifact
- EvidenceRecord
- Evaluation
- EvaluationCase
- MetricDefinition
- MetricObservation
- LearningRecord

### Commercial operations
- Customer
- Contact
- Lead
- Account
- Opportunity
- Product
- Offer
- Order
- Invoice
- Expense
- Budget
- Forecast
- Vendor
- ContractRecord
- SupportCase
- Campaign

These are logical entities; implementation may normalize or combine them where integrity and access controls remain clear.

## 3. Key relationships

- Organization has many Ventures.
- Venture has many VentureMemberships, Goals, Projects, Customers, Products, Budgets, Decisions and Policies.
- Department has many RoleDefinitions.
- RoleDefinition may have many RoleAssignments.
- RoleAssignment links a worker to a role, manager, venture scope and permission set.
- AgentInstance executes one or more bounded AgentRuns.
- AgentRun is assigned to a RoleAssignment and a Task.
- Task has one accountable owner and may have multiple contributors and dependencies.
- ApprovalRequest references one exact proposed action and its scope.
- ApprovalDecision references an ApprovalRequest and exact payload hash.
- CapabilityInvocation references the capability, provider adapter, AgentRun, venture and usage record.
- EvidenceRecord supports a deliverable, decision, evaluation or audit event.
- SharedServiceGrant explicitly authorizes a defined central service to access specific venture data for a specific purpose.

## 4. Context resolution

Every request must resolve:
1. actor identity;
2. organization;
3. venture scope (or explicitly global);
4. role assignment;
5. task and objective;
6. allowed data sources;
7. action permission and approval status.

If any material scope is ambiguous, return NEEDS_CLARIFICATION or BLOCKED. Do not default to the broadest scope.

## 5. Source authority

Default authority order:
1. authoritative transactional/identity system
2. approved structured records
3. approved policy and versioned documents
4. approved internal communication
5. external web/provider results
6. model inference

A lower-authority source cannot silently override a higher one. Conflicts between authoritative sources require a defined precedence rule or human resolution.

## 6. State models

### Venture
PROPOSED, DISCOVERY, VALIDATION, ACTIVE, PAUSED, WINDING_DOWN, ARCHIVED.

### Role assignment
PROPOSED, ACTIVE, PAUSED, ENDED, REVOKED.

### Agent run
QUEUED, RUNNING, NEEDS_APPROVAL, REVIEW, SUCCEEDED, FAILED, BLOCKED, CANCELLED.

### Approval
DRAFT, SUBMITTED, APPROVED, REJECTED, EXPIRED, REVOKED.

### Provider
DISCOVERED, EVALUATED, APPROVED, CONNECTED, ENABLED, MONITORED, SUSPENDED, REJECTED, DISCONNECTED.

State transitions must be validated by deterministic code and recorded as events.

## 7. Multi-tenant isolation invariants

- No cross-venture query without explicit authorization.
- No global cache of private venture records.
- No unscoped provider credentials.
- No shared agent memory that bypasses venture permissions.
- No aggregate metric that can reveal protected information through small-group inference.
- No background task that continues external execution after its venture is paused or permission is revoked.
- Revoking a role or grant blocks future calls and cancels or pauses active work where safe.

## 8. Data lifecycle

Define retention by data class and jurisdiction. Store only what is needed. Separate operational state, immutable audit evidence, and retrieval knowledge. Support export and controlled deletion. Secrets and credentials never enter ordinary business records or source control.
