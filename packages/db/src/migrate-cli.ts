import { runMigrations } from './migrate.js';

// `pnpm db:migrate` (dev) / `pnpm db:migrate:test` (disposable test DB).
// Prints the database name and migration tags only, never the connection string.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('[db:migrate] DATABASE_URL is not set. Run `pnpm services:bootstrap` first.');
  process.exit(1);
}
try {
  const r = await runMigrations({ databaseUrl, nodeEnv: process.env.NODE_ENV });
  console.warn(
    `[db:migrate] ${r.database}: applied ${r.applied.length} (${r.applied.join(', ') || 'none pending'}); ${r.total} recorded`,
  );
} catch (err) {
  console.error('[db:migrate] failed:', err instanceof Error ? err.message : 'unknown error');
  process.exit(1);
}
