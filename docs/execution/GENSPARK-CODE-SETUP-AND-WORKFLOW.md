# Genspark Code — Repository Execution Workflow

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

Status: approved tool-selection guidance; not an execution receipt.  
Target repository: `Sparkmind-obp-off/orvethen`  
Target product: ORVETHEN OPC Agentic OS only.

## 1. Use the correct Genspark product

Use **Genspark Code → Existing code → Existing GitHub Project**. Connect the GitHub repository `Sparkmind-obp-off/orvethen`.

Do not use AI Chat as the primary implementation surface. AI Chat can help critique prompts or explain design, but the implementation needs the Code workspace that can inspect files, edit a repository, run scripts and tests, and push changes.

Genspark's official help currently documents that Existing GitHub projects run in a temporary sandbox. It can pause after roughly one hour of inactivity and may be deleted within hours. Push completed work to GitHub before leaving the workspace. Do not treat the temporary sandbox as durable storage.

## 2. First-session procedure

1. Open Genspark Code.
2. Choose **Existing code** / **Existing GitHub Project**.
3. Authorize GitHub through Genspark's GitHub tab.
4. Select exactly `Sparkmind-obp-off/orvethen`.
5. Select the intended working branch. Prefer a dedicated branch such as `genspark/opc-development`; do not overwrite `main` or force-push. If branch selection is unavailable, stop and ask before making broad changes.
6. Choose the model using `docs/execution/MODEL-SELECTION-AND-CREDIT-POLICY.md`.
7. Paste the persistent System Prompt from `docs/execution/GENSPARK-MASTER-SYSTEM-PROMPT.md` first, then the Master Execution Prompt from `docs/execution/GENSPARK-MASTER-EXECUTION-PROMPT.md`.
8. Require a repository inventory and plan before code changes.
9. Execute only the authorized milestone. Begin with M0; do not jump to autonomous agents or provider integrations.
10. Run tests and inspect the diff. Push a small checkpoint to GitHub after the milestone and before ending the session.

## 3. Existing GitHub project caveats

- Existing GitHub projects are temporary sandboxes, not a permanent build host.
- Push every completed milestone to the target repository.
- Do not assume Preview or Publish tabs are available for an Existing GitHub project; Genspark documents these tabs as hidden for that project type.
- Do not publish or deploy from Genspark.
- Keep production deployment as a separate owner-controlled process using the documented Cloudflare/Wrangler workflow.
- If the GitHub integration cannot preserve a branch or the agent cannot confirm the push, stop and report the blocker. Do not claim that a change is saved merely because it appears in the temporary workspace.

## 4. Checkpoint cadence

Push after:
- repository inventory and M0 harness,
- each completed control-plane slice,
- each policy/approval/audit slice,
- each later milestone.

Each checkpoint report must include:
- repository and branch,
- before/after commit SHA,
- changed file list,
- exact commands run,
- test results,
- known failures,
- whether the push was confirmed.

## 5. Cost and safety

- Check the model's displayed credit estimate before starting.
- One task, one selected model, one output. Avoid multi-model fan-out and repeated full-repository re-analysis.
- No image/video generation, external paid actors, external provider API calls, or paid cloud resources.
- Do not create or change Cloudflare resources, production secrets, production databases or production deployments.
- No GitHub Actions or CI/CD workflow creation.
- No real venture data. Use synthetic fixtures for tests.
