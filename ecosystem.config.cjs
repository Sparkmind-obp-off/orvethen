// LOCAL ONLY: wrangler's free local emulation (miniflare + local SQLite). No Cloudflare account or network resource is used.
module.exports = {
  apps: [
    {
      name: 'orvethen',
      script: 'npx',
      args: 'wrangler dev --local --ip 0.0.0.0 --port 3000',
      env: { WRANGLER_SEND_METRICS: 'false', CI: '1' },
      watch: false,
      instances: 1,
      exec_mode: 'fork',
    },
  ],
}
