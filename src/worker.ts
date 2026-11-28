import { createApp } from './api/app'
import type { Db } from './lib/db'

interface Env {
  DB: D1Database
  ASSETS?: Fetcher
  SESSION_SECRET?: string
  /** Local development only. Also refused unless the request host is loopback. */
  DEV_AUTH?: string
}

export default {
  fetch(req: Request, env: Env): Promise<Response> | Response {
    const app = createApp({
      db: env.DB as unknown as Db,
      sessionSecret: env.SESSION_SECRET,
      devAuth: env.DEV_AUTH === '1',
      assets: env.ASSETS,
    })
    return app.fetch(req)
  },
}
