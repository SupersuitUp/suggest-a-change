import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/client/**/*.test.{ts,tsx}', 'test/server/**/*.test.ts', 'test/github/**/*.test.ts', 'test/relay-app/**/*.test.ts'],
    environment: 'node',
    // A longer findBy/waitFor (test/setup.ts) needs a test timeout above it, so the wait that hung is what fails (#5).
    setupFiles: ['test/setup.ts'],
    testTimeout: 20_000,
  },
})
