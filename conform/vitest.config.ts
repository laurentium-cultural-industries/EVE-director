import { defineConfig } from 'vitest/config'
import { workflow } from '@workflow/vitest'
export default defineConfig({
  plugins: [workflow({ cwd: import.meta.dirname + '/src' })],
  test: { include: ['../test/*.integration.ts'], testTimeout: 60_000 },
})
