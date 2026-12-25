import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'tests/unit/**/*.test.ts', 'tests/analytics/**/*.unit.test.ts',
      'tests/ingest/**/*.unit.test.ts', 'tests/**/*.integration.test.ts'],
  },
})
