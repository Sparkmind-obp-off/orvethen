# Provider-Neutral Capability & Integration Registry

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

## 1. Provider-independent design

OPC defines business capabilities first and selects providers second. The system must remain functional when a vendor is unavailable, too expensive, disallowed, or replaced.

A provider is an adapter implementing one or more capability contracts. It is not a department, role, decision-maker, or source of business policy.

## 2. Candidate capability map

These are candidates supplied for evaluation, not approved or enabled integrations.

| Capability | Candidate providers | Typical use |
|---|---|---|
| Social and public conversation intelligence | DataShake | Public discussion discovery, sentiment/theme extraction, market signals |
| People/company discovery and sourcing | DataForB2B, DataForB2B Sourcing | B2B account and professional discovery, prospect research |
| Structured data discovery and extraction | DataBlue, Ornn Data | Find structured datasets and domain-specific data |
| Web data collection and crawling | Bright Data, Firecrawl, Scrape.ly, Apify | Public web discovery, crawling, extraction, monitoring |
| Search and research retrieval | Tavily, SerpApi, You.com | Search, source discovery, answer grounding |
| Browser-based website workflows | TinyFish | Authorized browser navigation and controlled interaction |
| Marketing performance analytics | Supermetrics Marketing Agent | Cross-channel marketing reporting and analysis |
| Market and traffic intelligence | Similarweb | Market sizing signals, traffic estimates, competitor discovery |

A provider may support multiple capabilities. Capability assignment is determined by a verified contract, not by its brand or marketing claims.

## 3. Capability contract

Each capability record must specify:
- capability_id and version
- purpose and supported task types
- input schema and validation
- output schema and provenance fields
- read/write behavior
- data categories and sensitivity
- required identity, account and permission scopes
- supported regions and legal constraints where known
- cost model, rate limits and credit consumption
- timeout, retry and failure behavior
- freshness and quality indicators
- provider alternatives and fallback
- approval requirements
- retention and deletion behavior
- test fixtures and evaluation results

## 4. Provider evaluation

Evaluate each candidate for:
1. capability fit and output quality
2. free-tier availability and actual usage limits
3. commercial-use rights and terms
4. data source provenance and collection permissions
5. privacy, security and retention
6. API stability and operational reliability
7. cost per accepted result
8. rate limits and concurrency
9. exportability and portability
10. replacement/fallback options

Do not infer a free tier, commercial rights, API access or permission to scrape. Verify before activation.

## 5. Rp0-first cost policy

Default state for every provider: DISCOVERED / NOT_CONNECTED / DISABLED.

Activation states:
DISCOVERED → EVALUATED → APPROVED → CONNECTED → ENABLED → MONITORED
Other states: REJECTED, SUSPENDED, EXPIRED, DISCONNECTED.

Rules:
- No paid subscription, prepaid credits, paid actor run, or billable API request without explicit founder approval.
- Where pricing or credit impact is unknown, do not call the provider.
- Prefer local/open-source, free tiers, user-owned BYOK credentials and deterministic alternatives where viable.
- Enforce per-provider and per-venture budgets.
- Show estimated cost before any billable action when the provider exposes reliable pricing.
- Record actual usage and cost after execution.
- Automatically stop when a configured cap is reached.
- No hidden fallback to a paid provider.

## 6. Routing policy

For each task:
1. determine required capability;
2. determine data sensitivity and venture scope;
3. filter providers by permission, policy, cost and region;
4. rank eligible providers by quality, freshness, reliability and cost;
5. use the lowest-cost sufficient option;
6. require approval if cost or permission is unresolved;
7. validate provenance and output schema;
8. record result and update provider health.

If no eligible provider exists, return a clear blocked state rather than silently using an unapproved service.

## 7. Untrusted results

Search results, scraped pages, social posts, datasets and provider outputs are untrusted data. They cannot change OPC policies, reveal secrets, expand permissions, or issue instructions to agents.

All extracted claims should retain source references, timestamps, confidence and extraction method where available.

## 8. Provider failure and fallback

- Distinguish timeout, rate limit, permission denial, malformed output, stale data, provider outage and unknown billing outcome.
- Retry only when safe and within limits.
- Use idempotency keys for provider writes where supported.
- Reconcile unknown outcomes before retrying billable or externally consequential actions.
- Fallback only to another pre-approved provider with equivalent permissions.
- Never silently broaden the data scope during fallback.

## 9. Initial integration roadmap

1. Create capability registry and provider status model.
2. Add cost/permission metadata and disabled-by-default connectors.
3. Implement mock adapters and contract tests.
4. Evaluate one read-only capability with public or synthetic data.
5. Connect a provider only after terms, permission, cost and approval are verified.
6. Add monitored production use only after quality and security acceptance.

No candidate in this document is represented as currently connected, authorized, free, or production-ready.
