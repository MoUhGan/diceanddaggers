import { readFileSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

/** Default location of the committed, versioned SQL migrations. */
export const MIGRATIONS_FOLDER = new URL('../drizzle', import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  '$1',
);

// One constant advisory-lock key for "schema migrations" across every process.
const MIGRATION_LOCK_KEY = 7_206_400_001;

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export type MigrationResult = {
  database: string;
  applied: string[]; // migration tags applied by THIS run
  total: number; // migrations recorded after the run
};

type Journal = { entries: { idx: number; tag: string; when: number }[] };

function readJournal(folder: string): Journal {
  return JSON.parse(readFileSync(`${folder}/meta/_journal.json`, 'utf8')) as Journal;
}

/**
 * Apply pending migrations exactly once (T0.25).
 *
 * - Serialized: a session-level PostgreSQL advisory lock means concurrent runners
 *   (two terminals, or several replicas at Gate C) queue instead of racing.
 * - Forward-only and additive: no reset, no drop, no `drizzle-kit push`.
 * - Refuses a non-local database unless NODE_ENV=production (the single designated
 *   Railway migrator at Gate C/D), so a dev shell cannot migrate hosted data.
 */
export async function runMigrations(opts: {
  databaseUrl: string;
  migrationsFolder?: string | undefined;
  nodeEnv?: string | undefined;
}): Promise<MigrationResult> {
  const folder = opts.migrationsFolder ?? MIGRATIONS_FOLDER;
  const url = new URL(opts.databaseUrl);
  if (!LOOPBACK.has(url.hostname) && opts.nodeEnv !== 'production') {
    throw new Error('Refusing to migrate a non-local database outside NODE_ENV=production');
  }

  const journal = readJournal(folder);
  const client = new pg.Client({ connectionString: opts.databaseUrl });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    try {
      const before = await appliedHashes(client);
      await migrate(drizzle(client), { migrationsFolder: folder });
      const after = await appliedHashes(client);
      // Drizzle records each migration's created_at = journal "when"; map back to tags.
      const newWhen = new Set(after.filter((w) => !before.includes(w)));
      const applied = journal.entries.filter((e) => newWhen.has(e.when)).map((e) => e.tag);
      const db = await client.query<{ db: string }>('SELECT current_database() AS db');
      return { database: db.rows[0]?.db ?? '?', applied, total: after.length };
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    }
  } finally {
    await client.end();
  }
}

async function appliedHashes(client: pg.Client): Promise<number[]> {
  const exists = await client.query<{ t: string | null }>(
    `SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`,
  );
  if (!exists.rows[0]?.t) return [];
  const r = await client.query<{ created_at: string }>(
    'SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY id',
  );
  return r.rows.map((row) => Number(row.created_at));
}
