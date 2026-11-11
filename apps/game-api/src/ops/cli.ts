/**
 * Local backup / restore commands (P0-07).
 *
 *   pnpm backup            back up DEV (vtt_dev + vtt-local-dev)       -> C:\vtt-data\backups
 *   pnpm backup:test       back up TEST (vtt_test + vtt-local-test)
 *   pnpm backups:list      list backups with their sizes and counts
 *   pnpm restore:latest    restore the newest backup into RESTORE (vtt_restore + vtt-local-restore)
 *   pnpm restore <dir>     restore a specific backup folder into RESTORE
 *
 *   pnpm uploads:cleanup   REPORT abandoned (expired, never confirmed) uploads in DEV; add
 *                          `-- --apply` to delete their objects and mark them expired (T2.25)
 *
 * There is intentionally NO command that restores over dev data. Replacing the working
 * database is a manual, owner-approved procedure (docs/LOCAL_RECOVERY.md).
 * Output shows names, counts and checksums only - never connection strings or keys.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import pg from 'pg';
import { loadEnv, type Env } from '../env.js';
import { cleanupExpiredUploads } from '../assets/asset-service.js';
import { PrivateAssetStore } from '../assets/private-asset-store.js';
import { createS3Client } from '../infra/storage.js';
import { createBackup } from './backup.js';
import { BACKUP_ROOT } from './common.js';
import { reconcile, type ReferencedObject } from './reconcile.js';
import { readManifest, restoreBackup } from './restore.js';

const ENV_FILES = { dev: '.env.local', test: '.env.test.local', restore: '.env.restore.local' };
type EnvName = keyof typeof ENV_FILES;

function envFor(name: EnvName): Env {
  const file = fileURLToPath(new URL(`../../${ENV_FILES[name]}`, import.meta.url));
  if (!existsSync(file))
    throw new Error(`Missing apps/game-api/${ENV_FILES[name]}; run pnpm services:bootstrap`);
  return loadEnv({ ...parseEnv(readFileSync(file, 'utf8')), NODE_ENV: 'development' });
}

function backups(): string[] {
  if (!existsSync(BACKUP_ROOT)) return [];
  return readdirSync(BACKUP_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(BACKUP_ROOT, d.name, 'manifest.json')))
    .map((d) => d.name)
    .sort();
}

/** Asset references from the restored DB: the real `assets` table once Phase 2 adds it. */
async function referencedAssets(databaseUrl: string): Promise<ReferencedObject[] | null> {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try {
    const t = await c.query<{ t: string | null }>(`SELECT to_regclass('public.assets')::text AS t`);
    if (!t.rows[0]?.t) return null;
    const r = await c.query<ReferencedObject>(
      `SELECT object_key AS "objectKey", checksum_sha256 AS sha256, byte_size::int AS "byteSize"
       FROM assets WHERE deleted_at IS NULL`,
    );
    return r.rows;
  } finally {
    await c.end();
  }
}

const log = (s: string) => console.warn(s);

async function main(): Promise<void> {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'backup') {
    const name = (arg ?? 'dev') as EnvName;
    if (name !== 'dev' && name !== 'test') throw new Error('backup target must be dev or test');
    const env = envFor(name);
    const started = Date.now();
    const { dir, manifest: m } = await createBackup({
      databaseUrl: env.databaseUrl,
      storage: env.storage,
      backupRoot: BACKUP_ROOT,
    });
    log(`[backup] ${name}: ${dir}`);
    log(`  database ${m.database.name}: ${m.database.bytes} bytes, sha256 ${m.database.sha256}`);
    for (const [t, n] of Object.entries(m.database.tableCounts)) log(`    ${t}: ${n}`);
    log(`  objects ${m.objects.bucket}: ${m.objects.count} files, ${m.objects.totalBytes} bytes`);
    log(`  took ${Date.now() - started} ms`);
    return;
  }
  if (cmd === 'list') {
    const all = backups();
    if (all.length === 0) log(`[backups] none in ${BACKUP_ROOT}`);
    for (const b of all) {
      const m = readManifest(join(BACKUP_ROOT, b));
      log(
        `${b}  db=${m.database.name} rows=${Object.values(m.database.tableCounts).reduce((a, n) => a + n, 0)} objects=${m.objects.count}`,
      );
    }
    return;
  }
  if (cmd === 'restore') {
    const all = backups();
    const dir = !arg || arg === 'latest' ? all.at(-1) : arg;
    if (!dir) throw new Error(`no backups in ${BACKUP_ROOT}`);
    const backupDir = existsSync(dir) ? resolve(dir) : join(BACKUP_ROOT, dir);
    const target = envFor('restore');
    const r = await restoreBackup({
      backupDir,
      databaseUrl: target.databaseUrl,
      storage: target.storage,
    });
    log(`[restore] ${backupDir} -> ${r.targetDatabase} + ${r.targetBucket}`);
    log(`  table counts match manifest: ${r.tableCounts.match}`);
    log(
      `  objects restored: ${r.objects.restored}/${r.objects.expected}, checksums match: ${r.objects.checksumsMatch}`,
    );
    const refs = await referencedAssets(target.databaseUrl);
    const s3 = createS3Client(target.storage);
    try {
      const rep = await reconcile(refs ?? [], s3, target.storage.bucket);
      log(
        `  reconciliation${refs ? '' : ' (no assets table yet - Phase 2; every object counts as unreferenced)'}:`,
      );
      log(
        `    referenced+present ${rep.referencedPresent}, missing ${rep.missing.length}, mismatched ${rep.mismatched.length}, unreferenced ${rep.orphaned.length}`,
      );
    } finally {
      s3.destroy();
    }
    if (!r.tableCounts.match || !r.objects.checksumsMatch) process.exitCode = 1;
    return;
  }
  if (cmd === 'uploads-cleanup') {
    const name = (arg && !arg.startsWith('--') ? arg : 'dev') as EnvName;
    if (name !== 'dev' && name !== 'test') throw new Error('cleanup target must be dev or test');
    const apply = process.argv.includes('--apply');
    const env = envFor(name);
    const pool = new pg.Pool({ connectionString: env.databaseUrl });
    const s3 = createS3Client(env.storage);
    try {
      const r = await cleanupExpiredUploads(pool, new PrivateAssetStore(s3, env.storage.bucket), {
        apply,
      });
      log(
        `[uploads] ${name}: ${r.found} abandoned upload(s) found${apply ? `, ${r.removed} removed` : ' (report only; add --apply to remove)'}`,
      );
    } finally {
      s3.destroy();
      await pool.end();
    }
    return;
  }
  throw new Error(
    'usage: ops backup <dev|test> | ops list | ops restore [latest|<dir>] | ops uploads-cleanup [dev|test] [--apply]',
  );
}

main().catch((err: unknown) => {
  console.error('[ops] failed:', err instanceof Error ? err.message : 'unknown error');
  process.exit(1);
});
