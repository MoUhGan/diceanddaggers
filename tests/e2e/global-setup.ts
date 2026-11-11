import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { runMigrations } from '@vtt/db/migrate';

/** Bring the disposable test database up to the current schema before E2E runs. */
export default async function globalSetup(): Promise<void> {
  const env = parseEnv(readFileSync('apps/game-api/.env.test.local', 'utf8'));
  const databaseUrl = env.DATABASE_URL ?? '';
  if (!new URL(databaseUrl).pathname.endsWith('_test')) throw new Error('E2E guard: not a test DB');
  const r = await runMigrations({ databaseUrl });
  console.warn(
    `[e2e] ${r.database}: ${r.total} migrations recorded (${r.applied.length} applied now)`,
  );
}
