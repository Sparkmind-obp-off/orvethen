# Model Selection & Genspark Credit Policy

> Product identity: **ORVETHEN** is the master brand; **OPC Agentic OS** is the flagship product descriptor. See [Brand Identity](../brand/BRAND-IDENTITY.md).

Status: selection recommendation based on public model documentation available on 28 November 2026. The model list and credit prices visible in the user's Genspark account are authoritative for actual availability and spend.

## 1. Short recommendation

For building ORVETHEN OPC Agentic OS in Genspark Code:

- **Primary coding model: Claude Opus 5.5**, if it appears in the Genspark Code model picker and its displayed credit cost is acceptable. It is explicitly positioned for long-running agentic coding and complex systems engineering.
- **Cost-controlled implementation fallback: Claude Sonnet 5.5 or GPT-6.2 Sol**, if listed. Use the one with the lower displayed cost that still passes the repository's test/evaluation gate.
- **Independent architecture/security review: GPT-6.2 Astra or Gemini 4 Hydrogen**, if available. Use it on a bounded diff or milestone review, not on every routine edit.
- **Do not default to multi-model / Mixture-of-Agents.** It increases usage and is unnecessary for ordinary implementation turns.
- **DeepSeek V4.1 Flash** can be a low-cost helper for bounded explanations, test-case drafts or routine code review if available. Do not make it the only reviewer for critical authorization, tenancy or security changes without an independent stronger review.

The recommendation is conditional on the actual model picker in Genspark Code. Do not assume a model is available merely because it exists at its provider.

## 2. Comparison for this project

| Candidate | Best role in OPC build | Recommendation |
|---|---|---|
| Claude Opus 5.5 | Complex implementation, multi-file refactors, architecture-sensitive coding, long-running agentic tasks | Preferred primary when credit estimate is reasonable |
| Claude Sonnet 5.5 | Routine implementation and iterative fixes with lower latency/cost than Opus | Best cost-controlled Claude alternative |
| GPT-6.2 Astra | Difficult reasoning, architecture critique, security and acceptance review | Independent reviewer; reserve for high-impact reviews |
| GPT-6.2 Sol | General coding and agent workflows with a lower-cost positioning than Astra | Strong everyday implementation alternative |
| Gemini 4 Hydrogen | Strong frontier reasoning and coding/agentic evaluation profile | Independent reviewer or alternative primary after a small benchmark |
| Gemini 4 Carbon | Efficient Gemini 4 family option | Use for lower-cost bounded work if available and quality is sufficient |
| DeepSeek V4.1 Flash | Cost-sensitive coding, routine helper tasks, test drafts | Helper only until validated against this repository |
| Other models (GLM, MiniMax, Kimi, Grok, Nemotron) | Candidate alternatives | Consider only if the picker shows them and a small task benchmark demonstrates value |

This is not a universal model leaderboard. Tool use, code-editing reliability, context handling, sandbox behavior and the model's performance on this exact repository matter more than a general benchmark.

## 3. Small benchmark before committing the full build

If two candidate models are close in displayed credit cost, give each the same bounded, read-only task:

"Inspect the ORVETHEN ORVETHEN OPC Agentic OS repository and its architecture documents. Do not modify files. Identify the five highest-risk implementation gaps for M0–M2, cite exact repository paths, and propose a minimal first code slice with tests."

Score each output from 0–5 on:
1. Correct repository understanding.
2. Correct use of existing architecture and constraints.
3. Specificity of testable implementation plan.
4. Recognition of security, tenant-isolation and approval risks.
5. No invented files, commands, test results or capabilities.

Use one run per candidate only if the displayed cost is acceptable. Do not burn credits on repeated prompt variants. If one candidate is clearly better, stop the comparison and use it.

## 4. Credit protection rules

The user's reported balance is approximately 3,100 credits; this has not been independently verified. Check the live Genspark Credits page and model picker before each substantial run.

- Record the displayed model cost before starting.
- Reserve a meaningful portion of the balance for implementation and final repair; do not spend most credits on model comparisons.
- Start with one model and one task.
- Keep prompts scoped to one milestone or a small vertical slice.
- Ask the agent to inspect existing files before it generates replacements.
- Do not ask it to repeatedly restate all documentation on every turn; point it to repository paths and ask it to cite only relevant sections.
- Avoid Auto-select / multi-model fan-out unless the interface clearly shows its cost and the task justifies it.
- Do not generate video, images, slide decks or unrelated research assets during software implementation.
- If a task's estimated cost is unexpectedly high, cancel before starting and reduce scope.

## 5. Important distinction: Genspark credits vs external infrastructure

Genspark credits are not the same as Cloudflare resource costs or external provider charges. The project is Rp0-first:
- No paid model/API provider called from the built application.
- No paid actors or scraping credits.
- No paid Cloudflare plan, add-on, or resource commitment.
- No paid domain, service or subscription.
- No silent paid fallback.

The coding agent's own Genspark credit usage is governed by the user's Genspark account and its displayed model pricing. External runtime integrations remain disabled unless explicitly approved.

## 6. Sources

- Genspark Credits Guide: https://www.genspark.ai/helpcenter/credits-guide
- Genspark Code: https://www.genspark.ai/helpcenter/ai-developer
- Anthropic Claude Opus 5.5: https://platform.claude.com/docs/en/models/opus-5-5/overview
- Anthropic Claude Opus 5.5 announcement: https://www.anthropic.com/claude-opus-5-5
- OpenAI API model catalogue: https://developers.openai.com/api/docs/models
- Google DeepMind Gemini models: https://deepmind.google/models/gemini/
- DeepSeek API updates: https://api-docs.deepseek.com/updates/

Always re-check the live picker and current provider documentation. Public model catalogues do not guarantee availability inside a particular Genspark account.
