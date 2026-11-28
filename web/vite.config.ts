import { defineConfig } from 'vite'

export default defineConfig({
  root: new URL('.', import.meta.url).pathname,
  build: { outDir: '../dist/client', emptyOutDir: true, sourcemap: false, target: 'es2022' },
})
