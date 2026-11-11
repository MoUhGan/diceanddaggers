/**
 * T1.20 — PostgreSQL-restart persistence drill (local test environment only).
 *
 *   pnpm drill:persistence seed     act out the scenario, save every view
 *   (restart PostgreSQL — and/or the API — however you like)
 *   pnpm drill:persistence verify   rebuild everything from scratch and compare
 *   pnpm drill:persistence cleanup  remove the drill's rows and file
 *
 * Records `pg_postmaster_start_time()` at seed and verify, so the result states whether
 * PostgreSQL really restarted in between. Uses ONLY the `*_test` database; the drill
 * file (ids and expected views, no secrets) lives in <VTT_DATA_ROOT>/drills/.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from './full-app.js';
import { playScenario, snapshot, type Call } from './scenario.js';
import { createWorld, restoreWorld, type SavedWorld, type World } from './world.js';

type DrillFile = {
  world: SavedWorld;
  campaignId: string;
  seededAt: string;
  postgresStartedAt: string;
  views: Record<string, unknown>;
};

const dataRoot = process.env.VTT_DATA_ROOT ?? 'C:/vtt-data';
const file = join(dataRoot, 'drills', 'persistence-latest.json');

async function main(): Promise<number> {
  const command = process.argv[2];
  const env = loadEnv(process.env);
  const pool = createDbPool(env.databaseUrl);
  const key = newTestKey(); // a fresh key each run: tokens are re-signed, sessions persist
  const app = await buildFullApp(env, pool, key);
  const pgStart = async () =>
    (
      await pool.query<{ t: Date }>('SELECT pg_postmaster_start_time() AS t')
    ).rows[0]?.t.toISOString() ?? '';
  const callFor =
    (w: World): Call =>
    async (who, method, url, opts = {}) => {
      const r = await w.as(app, who, method, url, opts);
      return { status: r.statusCode, json: r.statusCode === 204 ? null : r.json() };
    };

  try {
    if (command === 'seed') {
      const w = await createWorld(pool, key);
      const campaignId = await playScenario(w, callFor(w));
      const views = await snapshot(w, callFor(w), campaignId);
      const drill: DrillFile = {
        world: w.save(),
        campaignId,
        seededAt: new Date().toISOString(),
        postgresStartedAt: await pgStart(),
        views,
      };
      mkdirSync(join(dataRoot, 'drills'), { recursive: true });
      writeFileSync(file, JSON.stringify(drill, null, 2));
      console.warn(
        `[drill] seeded run ${w.runId}: ${Object.keys(views).length} views saved to ${file}`,
      );
      console.warn(
        `[drill] PostgreSQL started at ${drill.postgresStartedAt}. Now restart it, then run verify.`,
      );
      return 0;
    }

    const drill = JSON.parse(readFileSync(file, 'utf8')) as DrillFile;
    const w = await restoreWorld(pool, key, drill.world);

    if (command === 'verify') {
      const now = await pgStart();
      const restarted = now > drill.postgresStartedAt;
      const views = await snapshot(w, callFor(w), drill.campaignId);
      const changed = Object.keys(drill.views).filter(
        (k) => !isDeepStrictEqual(views[k], drill.views[k]),
      );
      console.warn(
        `[drill] seeded ${drill.seededAt}; PostgreSQL started ${drill.postgresStartedAt} → now ${now}`,
      );
      console.warn(`[drill] PostgreSQL restarted since seed: ${restarted ? 'YES' : 'NO'}`);
      console.warn(
        `[drill] views compared: ${Object.keys(drill.views).length}; identical: ${Object.keys(drill.views).length - changed.length}`,
      );
      for (const k of changed) console.warn(`[drill] CHANGED: ${k}`);
      const pass = changed.length === 0 && restarted;
      console.warn(
        `[drill] RESULT: ${pass ? 'PASS' : changed.length ? 'FAIL (data changed)' : 'INCONCLUSIVE (no restart)'}`,
      );
      return pass ? 0 : 1;
    }

    if (command === 'cleanup') {
      await w.cleanup();
      rmSync(file, { force: true });
      console.warn(`[drill] removed run ${w.runId} and ${file}`);
      return 0;
    }

    console.error('usage: drill:persistence seed | verify | cleanup');
    return 2;
  } finally {
    await app.close();
    await pool.end();
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error('[drill] failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
