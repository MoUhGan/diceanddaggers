/**
 * P0-07 local recovery drill (T0.34-T0.36; TEST_PLAN T0-09; ASSET_STORAGE AS-22, AS-23).
 *
 * Source:  disposable TEST environment (vtt_test + vtt-local-test), seeded with synthetic data.
 * Target:  disposable RESTORE environment (vtt_restore + vtt-local-restore).
 * The developer's dev database and bucket are never read or written here.
 *
 * Until Phase 2 adds the real `assets` table, the drill uses a test-only reference table
 * (recovery_drill_assets) created in vtt_test, standing in for asset metadata.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { S3Client } from '@aws-sdk/client-s3';
import { EXPECTED_MIGRATIONS } from '@vtt/db';
import { runMigrations } from '@vtt/db/migrate';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv, type Env } from '../env.js';
import { createS3Client } from '../infra/storage.js';
import { createBackup, type BackupManifest } from './backup.js';
import { sha256 } from './common.js';
import { emptyBucket, listKeys, putObject } from './object-store.js';
import { reconcile, type ReferencedObject } from './reconcile.js';
import { RestoreRefusedError, restoreBackup } from './restore.js';

const testEnv = loadEnv(process.env);
const restoreEnvFile = fileURLToPath(new URL('../../.env.restore.local', import.meta.url));
const restoreEnv: Env = loadEnv({
  ...parseEnv(readFileSync(restoreEnvFile, 'utf8')),
  NODE_ENV: 'test',
});
if (
  !restoreEnv.databaseUrl.endsWith('/vtt_restore') ||
  restoreEnv.storage.bucket !== 'vtt-local-restore'
) {
  throw new Error('Drill guard: .env.restore.local must target vtt_restore / vtt-local-restore');
}

const workDir = mkdtempSync(join(tmpdir(), 'vtt-drill-'));
const backupRoot = join(workDir, 'backups');
let testS3: S3Client;
let restoreS3: S3Client;
let backup: { dir: string; manifest: BackupManifest };
const seeded: { key: string; body: Buffer }[] = [];

async function query<T extends pg.QueryResultRow>(
  url: string,
  sql: string,
  params: unknown[] = [],
) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query<T>(sql, params)).rows;
  } finally {
    await c.end();
  }
}

async function referencedIn(url: string): Promise<ReferencedObject[]> {
  return query<ReferencedObject>(
    url,
    `SELECT object_key AS "objectKey", sha256, byte_size::int AS "byteSize" FROM recovery_drill_assets`,
  );
}

beforeAll(async () => {
  testS3 = createS3Client(testEnv.storage);
  restoreS3 = createS3Client(restoreEnv.storage);

  // --- Seed the test environment with synthetic data -----------------------------
  await runMigrations({ databaseUrl: testEnv.databaseUrl });
  await emptyBucket(testS3, testEnv.storage.bucket);
  const campaign = randomUUID();
  for (const kind of ['map', 'token', 'handout']) {
    const key = `campaigns/${campaign}/${kind}/${randomUUID()}/${randomUUID()}.bin`;
    const body = randomBytes(2048 + seeded.length * 1000);
    await putObject(testS3, testEnv.storage.bucket, key, body, 'application/octet-stream');
    seeded.push({ key, body });
  }
  const c = new pg.Client({ connectionString: testEnv.databaseUrl });
  await c.connect();
  try {
    await c.query('DROP TABLE IF EXISTS recovery_drill_assets');
    await c.query(
      `CREATE TABLE recovery_drill_assets (object_key text PRIMARY KEY, sha256 text NOT NULL, byte_size bigint NOT NULL)`,
    );
    for (const s of seeded) {
      await c.query('INSERT INTO recovery_drill_assets VALUES ($1, $2, $3)', [
        s.key,
        sha256(s.body),
        s.body.byteLength,
      ]);
    }
    await c.query('DELETE FROM profiles WHERE auth_user_id LIKE $1', ['drill_%']);
    await c.query('DELETE FROM "user" WHERE id LIKE $1', ['drill_%']);
    for (const n of [1, 2]) {
      await c.query(
        `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, true)`,
        [`drill_${n}`, `Drill ${n}`, `drill${n}@example.test`],
      );
      await c.query(`INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, $2)`, [
        `drill_${n}`,
        `Drill ${n}`,
      ]);
    }
  } finally {
    await c.end();
  }
}, 60_000);

afterAll(async () => {
  await emptyBucket(testS3, testEnv.storage.bucket);
  await query(testEnv.databaseUrl, 'DROP TABLE IF EXISTS recovery_drill_assets');
  testS3.destroy();
  restoreS3.destroy();
  rmSync(workDir, { recursive: true, force: true });
});

describe('local backup (T0.34, T0.35)', () => {
  it('produces a verified dump + object export with a checksummed manifest', async () => {
    backup = await createBackup({
      databaseUrl: testEnv.databaseUrl,
      storage: testEnv.storage,
      backupRoot,
    });
    const m = backup.manifest;
    expect(m.database.name).toBe('vtt_test');
    expect(m.database.tableCounts['public.profiles']).toBeGreaterThanOrEqual(2);
    expect(m.database.tableCounts['public.recovery_drill_assets']).toBe(3);
    expect(m.database.tableCounts['drizzle.__drizzle_migrations']).toBe(EXPECTED_MIGRATIONS.length);
    expect(m.objects.bucket).toBe('vtt-local-test');
    expect(m.objects.count).toBe(3);
    for (const s of seeded) {
      const item = m.objects.items.find((o) => o.key === s.key);
      expect(item?.sha256).toBe(sha256(s.body));
      expect(item?.file).toMatch(/^objects\/\d{6}\.bin$/); // keys never become paths
    }
  });
});

describe('restore into isolated disposable targets (T0.36)', () => {
  it('restores database + objects and every count and checksum matches', async () => {
    const report = await restoreBackup({
      backupDir: backup.dir,
      databaseUrl: restoreEnv.databaseUrl,
      storage: restoreEnv.storage,
    });
    expect(report.targetDatabase).toBe('vtt_restore');
    expect(report.tableCounts.match).toBe(true);
    expect(report.objects).toEqual({ expected: 3, restored: 3, checksumsMatch: true });

    // Restored records are usable and still constrained.
    const rows = await query<{ display_name: string }>(
      restoreEnv.databaseUrl,
      `SELECT display_name FROM profiles WHERE auth_user_id LIKE 'drill_%' ORDER BY 1`,
    );
    expect(rows.map((r) => r.display_name)).toEqual(['Drill 1', 'Drill 2']);
    const fk = await query(
      restoreEnv.databaseUrl,
      `
      SELECT 1 FROM pg_constraint WHERE conname = 'profiles_auth_user_id_user_id_fk'`,
    );
    expect(fk).toHaveLength(1);

    // DB records and restored bytes reconcile cleanly.
    const clean = await reconcile(
      await referencedIn(restoreEnv.databaseUrl),
      restoreS3,
      restoreEnv.storage.bucket,
    );
    expect(clean).toEqual({ referencedPresent: 3, missing: [], orphaned: [], mismatched: [] });
  });

  it('the restore role is confined to the restore database and bucket', async () => {
    for (const db of ['vtt_dev', 'vtt_test']) {
      const u = new URL(restoreEnv.databaseUrl);
      u.pathname = `/${db}`;
      const c = new pg.Client({ connectionString: u.toString() });
      await expect(c.connect()).rejects.toMatchObject({ code: '42501' });
      await c.end().catch(() => {});
    }
    for (const bucket of ['vtt-local-dev', 'vtt-local-test']) {
      await expect(listKeys(restoreS3, bucket)).rejects.toMatchObject({ name: 'AccessDenied' });
    }
  });
});

describe('reconciliation reports damage without deleting anything (T0.35, AS-23)', () => {
  it('flags a missing object, a corrupted object and an orphan', async () => {
    const [missing, corrupted] = seeded;
    if (!missing || !corrupted) throw new Error('fixture');
    const bucket = restoreEnv.storage.bucket;
    const orphanKey = `campaigns/${randomUUID()}/map/${randomUUID()}/orphan.bin`;
    await restoreS3.send(
      new (await import('@aws-sdk/client-s3')).DeleteObjectCommand({
        Bucket: bucket,
        Key: missing.key,
      }),
    );
    await putObject(restoreS3, bucket, corrupted.key, Buffer.from('tampered'));
    await putObject(restoreS3, bucket, orphanKey, Buffer.from('nobody references me'));

    const report = await reconcile(await referencedIn(restoreEnv.databaseUrl), restoreS3, bucket);
    expect(report).toEqual({
      referencedPresent: 1,
      missing: [missing.key],
      orphaned: [orphanKey],
      mismatched: [corrupted.key],
    });
    // Report only: the orphan is still there.
    expect(await listKeys(restoreS3, bucket)).toContain(orphanKey);
  });
});

describe('restore safety guards', () => {
  it('refuses to restore into the test or dev environment', async () => {
    await expect(
      restoreBackup({
        backupDir: backup.dir,
        databaseUrl: testEnv.databaseUrl,
        storage: testEnv.storage,
      }),
    ).rejects.toBeInstanceOf(RestoreRefusedError);
    const devLike = new URL(restoreEnv.databaseUrl);
    devLike.pathname = '/vtt_dev';
    await expect(
      restoreBackup({
        backupDir: backup.dir,
        databaseUrl: devLike.toString(),
        storage: restoreEnv.storage,
      }),
    ).rejects.toBeInstanceOf(RestoreRefusedError);
  });

  it('refuses a corrupted backup before touching the target', async () => {
    const before = await listKeys(restoreS3, restoreEnv.storage.bucket);
    const bad = join(workDir, 'corrupted-copy');
    cpSync(backup.dir, bad, { recursive: true });
    const first = backup.manifest.objects.items[0];
    if (!first) throw new Error('fixture');
    writeFileSync(join(bad, first.file), 'bit rot');
    await expect(
      restoreBackup({
        backupDir: bad,
        databaseUrl: restoreEnv.databaseUrl,
        storage: restoreEnv.storage,
      }),
    ).rejects.toThrow(/checksum mismatch/);
    expect(await listKeys(restoreS3, restoreEnv.storage.bucket)).toEqual(before); // untouched
  });
});
