import js from '@eslint/js';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import importX from 'eslint-plugin-import-x';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/coverage/**',
      'reference/**',
      '**/next-env.d.ts',
      'playwright-report/**',
      'test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    plugins: { 'import-x': importX },
    settings: {
      // Lets import-x parse the TypeScript files it follows (needed for no-cycle).
      'import-x/parsers': { '@typescript-eslint/parser': ['.ts', '.tsx', '.mts', '.cts'] },
      'import-x/extensions': ['.ts', '.tsx', '.mts', '.js', '.mjs'],
      'import-x/resolver-next': [
        createTypeScriptImportResolver({
          project: ['apps/*/tsconfig.json', 'packages/*/tsconfig.json', 'tests/tsconfig.json'],
          noWarnOnMultipleProjects: true,
        }),
      ],
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      // Circular imports are banned, across and within packages (CLAUDE.md §4, T0.04).
      'import-x/no-cycle': ['error', { ignoreExternal: true }],
      // Browser-facing web code must never pull in the database layer.
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['@vtt/db', '@vtt/db/*', 'pg'], message: 'Server-only.' }] },
      ],
    },
  },
  {
    // Plain Node scripts (bootstrap helpers, key rotation).
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly', URL: 'readonly', Buffer: 'readonly' },
    },
  },
  {
    // Server-only places that legitimately use the database layer.
    files: [
      'apps/game-api/**',
      'packages/db/**',
      'apps/web/src/lib/auth.ts',
      'apps/web/src/lib/profile.ts',
      'tests/e2e/global-setup.ts',
      'tests/e2e/fixtures/**',
      '**/*.int.test.ts',
    ],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // T1.18: fixture identities and test wiring are for tests only — application code
    // must never import them (they create users and sessions with known tokens).
    files: ['apps/game-api/src/**/*.ts'],
    ignores: ['**/*.test.ts', 'apps/game-api/src/test-support/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['**/test-support/*'], message: 'Test-only module.' }] },
      ],
    },
  },
);
