# Implementation Status (evidence-based)

Updated per milestone. "Implemented" means code + passing tests in this repository. Nothing here is deployed.

| Milestone | Status | Evidence |
|---|---|---|
| M0 Harness | implemented | package scripts, tsconfig, biome, vitest, ADR-0001 |
| M1 Control plane | implemented | `src/domain/{access,ventures,organization,audit}.ts`, `test/m1-tenancy.test.ts` |
| M2 Policy/approval/audit | implemented | `src/domain/{policy,approvals,controls}.ts`, `test/m2-policy.test.ts` |
| M3 Tasks/workflows | implemented | `src/domain/tasks.ts`, `migrations/0003_tasks.sql`, `test/m3-tasks.test.ts` |
| M4 Workforce | implemented | `src/domain/workforce.ts`, `migrations/0004_workforce.sql`, `test/m4-workforce.test.ts` |
| M5 Runtime | implemented (mock providers only) | `src/runtime/*`, `migrations/0005_runtime.sql`, `test/m5-runtime.test.ts` |
| M6 Cockpit | implemented (API + web client; local only) | `src/api/*`, `src/domain/cockpit.ts`, `web/*`, `test/m6-api.test.ts` |
| M7 Capability registry | implemented (mock adapters only) | `src/domain/registry.ts`, `src/runtime/capabilities.ts`, `migrations/0006_capabilities.sql`, `test/m7-registry.test.ts` |
| M8 Security/acceptance | implemented; verdict CONDITIONAL | `docs/security/M8-SECURITY-REVIEW-AND-ACCEPTANCE.md`, `test/m8-security.test.ts` |
