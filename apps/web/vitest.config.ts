import { defineConfig } from 'vitest/config';

// Unit tests only; *.int.test.ts need the local test database (`pnpm test:integration`).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.int.test.ts', '**/node_modules/**'],
  },
});
