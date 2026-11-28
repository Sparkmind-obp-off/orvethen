# ADR-0001: Stack, persistence adapter and local-first testing

Status: accepted (M0). Owner: Founder.

## Context
The repository was documentation-only (no code, no package manifest). Docs prescribe TypeScript, Cloudflare Workers, D1, R2 and a modular monolith, with a hard Rp0 budget and no provisioning of Cloudflare resources.

## Decisions
1. **TypeScript + Hono Worker + React-free vanilla/Vite web client.** Hono is small and Workers-native. The cockpit is a small Vite-built static client (no framework dependency) to keep the bundle minimal and avoid dependencies added only for convenience.
2. **Persistence behind a D1-shaped `Db` interface** (`src/lib/db.ts`). Production binds Cloudflare D1; tests run the same SQL migrations on in-memory `node:sqlite` (Node >= 22.13, free, no account). This keeps all domain logic testable with zero cloud resources.
3. **Deterministic policy in application code.** No LLM participates in authorization, approval or state transitions.
4. **Audit ledger is append-only and hash-chained** (SQL triggers block UPDATE/DELETE; chain verification detects tampering). Only payload hashes are stored.
5. **Zod** for boundary validation (the only runtime dependency besides Hono).
6. **R2, Queues, Workflows, Durable Objects, KV are NOT used.** No demonstrated requirement yet; tasks use a deterministic state machine in D1. Revisit when a durable async need is evidenced.
7. **No CI/CD, no deployment, no provisioning.** `wrangler.jsonc` is a local-only reference with a placeholder `database_id`.

## Consequences
- `npm run check` (lint + typecheck + tests + web build) is the single local gate.
- D1 and `node:sqlite` differences (e.g. transactions) are bridged by `Db.batch`; any SQL must remain portable SQLite.
