import { defineConfig } from 'vitest/config';

// Unit tests: no external services. Integration tests (*.int.test.ts) need the local
// PostgreSQL + SeaweedFS test environment and run via `pnpm test:integration`.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.int.test.ts', '**/node_modules/**'],
  },
});
