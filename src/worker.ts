import { createApp } from './api/app'
import { createIntegrityGuard } from './audit-anchor/guard'
import { createGithubAnchor } from './audit-anchor/github'
import { loadConfig, type RawEnv } from './config'
import { createAccessProvider } from './identity/cloudflare-access'
import type { Db } from './lib/db'

interface Env extends RawEnv {
  DB: D1Database
  ASSETS?: Fetcher
}

const UNAVAILABLE_HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' }

export default {
  fetch(req: Request, env: Env): Promise<Response> | Response {
    const cfg = loadConfig(env)
    if (!cfg.ok) {
      // Fail closed. Problems are logged by NAME only (never values); the response reveals nothing.
      console.error('config_invalid', cfg.problems.join('; '))
      return new Response(
        JSON.stringify({ error: { code: 'unavailable', message: 'Service unavailable' } }),
        {
          status: 503,
          headers: UNAVAILABLE_HEADERS,
        },
      )
    }
    const db = env.DB as unknown as Db
    const integrity = createIntegrityGuard({
      db,
      clock: () => new Date(),
      mode: cfg.mode,
      anchor:
        cfg.mode === 'production' && cfg.anchor
          ? {
              provider: createGithubAnchor({
                repo: cfg.anchor.repo,
                token: cfg.anchor.token,
                branch: cfg.anchor.branch,
              }),
              signingKey: cfg.anchor.signingKey,
            }
          : null,
      riskAccepted: cfg.mode === 'production' && cfg.anchorRiskAccepted,
    })
    if (cfg.mode === 'local') {
      return createApp({
        db,
        sessionSecret: cfg.sessionSecret,
        devAuth: cfg.devAuth,
        integrity,
        assets: env.ASSETS,
      }).fetch(req)
    }
    return createApp({
      db,
      sessionSecret: cfg.sessionSecret,
      identity: createAccessProvider({ ...cfg.access, clock: () => new Date() }),
      integrity,
      assets: env.ASSETS,
    }).fetch(req)
  },
}
