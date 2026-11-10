import { createPool, migrationStatus } from '@vtt/db';
import type pg from 'pg';
import type { ReadinessProbe } from '../app.js';

/**
 * Server-side PostgreSQL pool for game-api, built by the shared @vtt/db package so the
 * API and Better Auth (web) use identical connection settings. The connection string is
 * server-only config and is never logged or returned to clients.
 */
export function createDbPool(databaseUrl: string): pg.Pool {
  return createPool(databaseUrl);
}

export function databaseProbe(pool: pg.Pool): ReadinessProbe {
  return {
    name: 'database',
    check: async () => {
      const r = await pool.query<{ ok: number }>('SELECT 1 AS ok');
      return { ok: r.rows[0]?.ok === 1 };
    },
  };
}

/** Not ready until every migration this build expects has been applied (T0.40). */
export function schemaProbe(pool: pg.Pool): ReadinessProbe {
  return {
    name: 'schema',
    check: async () => {
      const s = await migrationStatus(pool);
      return s.upToDate ? { ok: true } : { ok: false, detail: 'migrations pending' };
    },
  };
}
