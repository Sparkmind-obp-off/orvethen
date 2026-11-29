# Deployment Runbook, Secrets Inventory, Backup and Rollback

Manual, founder-approved, Rp0. Never run `wrangler login`. Auth comes from `CLOUDFLARE_API_TOKEN`.
Config: `wrangler.production.jsonc`. Architecture: [ADR-0002](../adr/0002-deployment-architecture.md).

## 0. Preconditions (all must be true; otherwise STOP)
1. Founder supplied: founder email(s), Access team domain (account has `purple-rice-17ec.cloudflareaccess.com`; confirm it is the one to use).
2. A D1 slot is available (Free plan: 10 databases per account; the account is at 10). Founder decides which unused database may be removed, or whether to reuse one. Never delete a database without explicit approval.
3. Audit anchor decision: either (a) GitHub anchor repo + fine-scoped token + signing key, or (b) founder writes the exact literal `ANCHOR_RISK_ACCEPTED=I_ACCEPT_UNANCHORED_AUDIT_RISK` as a recorded risk acceptance. Without either, production writes are locked (423) by design.
4. `npm run check` green, `npm audit` clean, branch pushed.

## 1. Secrets inventory (Cloudflare secrets only; never in git)
| Name | Required | Rule |
|---|---|---|
| `SESSION_SECRET` | yes | random >= 32 chars; must differ from `ANCHOR_SIGNING_KEY` |
| `ACCESS_TEAM_DOMAIN` | yes | `<team>.cloudflareaccess.com` |
| `ACCESS_AUD` | yes | AUD tag of the Access application (>= 16 chars) |
| `FOUNDER_EMAILS` | yes | 1-5 comma-separated emails |
| `ANCHOR_REPO`, `ANCHOR_TOKEN`, `ANCHOR_SIGNING_KEY` | all three or none | partial config => 503; `ANCHOR_BRANCH` optional |
| `ANCHOR_RISK_ACCEPTED` | only if no anchor | exact literal, founder-authorized |
| `DEV_AUTH`, `ORVETHEN_ENV` | NEVER set | production default; DEV_AUTH => 503 |

Set with: `printf '%s' "$VALUE" | npx wrangler secret put NAME --config wrangler.production.jsonc` (value never echoed or committed).

## 2. First deploy
```bash
npm ci && npm run check && npm audit
npx wrangler d1 create orvethen-production   # needs a free D1 slot (account at 10/10 on 2026-11-29)            # then put the printed id in wrangler.production.jsonc
npx wrangler d1 export orvethen-production --remote --output backup-pre.sql   # backup (empty on first deploy)
npx wrangler d1 migrations apply orvethen-production --remote --config wrangler.production.jsonc
# create Access app for orvethen.biz.id (allow = founder emails only), record AUD, set secrets (section 1)
npm run preflight:prod -- --secrets-file /secure/path/outside/repo/orvethen-secrets.json   # all gates must PASS
npx wrangler deploy --config wrangler.production.jsonc --secrets-file /secure/path/outside/repo/orvethen-secrets.json
shred -u /secure/path/outside/repo/orvethen-secrets.json
```
`--secrets-file` uploads secrets atomically with the first version, so the Worker is never live without config
(`wrangler secret put` before the first deploy would otherwise create a script without assets).
The Access application already exists (deny-all, app id `1e3f9578-651c-4e65-9405-cb92b9859b00`); add one allow policy
with `include: [{ email: { email: <founder> } }]` per founder email, then copy its `aud` into `ACCESS_AUD`.
Create the Access application BEFORE the first deploy so the hostname is never public. Migrations are additive-only
(enforced by test); there is no down-migration, so rollback of schema = restore from backup.

## 3. Verification (PRODUCTION VERIFIED requires all)
- `curl -sI https://orvethen.biz.id/` => redirect/403 to Access login without a token; `/health` behaviour documented once seen.
- Founder logs in via Access; `/api/v1/me` shows `mode: production`, role `founder`.
- Non-allowlisted identity => 401/403. `GET /api/v1/audit/verify` => chain ok. Anchor status at `/api/v1/audit/anchor`.
- `wrangler tail` shows no `config_invalid`.

## 4. Subsequent releases
Backup (`d1 export --remote`) -> migrations apply -> `wrangler deploy` -> verify (section 3).

## 5. Rollback
- Code: `npx wrangler rollback --config wrangler.production.jsonc` (previous Worker version). Schema is additive, so older code keeps working.
- Data: `wrangler d1 time-travel restore orvethen-production --timestamp <ISO>` (Free: 7-day window) or import the pre-release export into a new database. Both need founder approval.
- Emergency stop: founder uses the global pause control (`POST /api/v1/controls/pause`); or remove the Access policy/route (blocks all access).

## 6. Audit-anchor operation
Checkpoints are HMAC-signed and written create-only to the anchor repo; the guard locks writes (423) on a detected rewrite or an unreachable anchor. Rotate `ANCHOR_SIGNING_KEY` only with a recorded cut-over checkpoint.

## 7. Deployment record
| Date | Commit (main) | Worker version | Notes |
|---|---|---|---|
| 2026-11-29 | see `git log` (release commit) | see `wrangler deployments list --config wrangler.production.jsonc` | first deploy; D1 `orvethen-production` fbee5e70; write-locked (no anchor, risk not accepted) |

Preflight for this mode: `npm run preflight:prod -- --secrets-file <file> --allow-write-lock`. Once the founder decides the
anchor, upload `ANCHOR_REPO`/`ANCHOR_TOKEN`/`ANCHOR_SIGNING_KEY` (or `ANCHOR_RISK_ACCEPTED`) with `wrangler secret put` and
redeploy; no code change is needed.
