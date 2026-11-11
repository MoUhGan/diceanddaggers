/**
 * T2.33 — the durable command pipeline against real PostgreSQL, through a TEST-ONLY
 * command that relabels real token rows (so locks, versions and rollbacks are real).
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { can } from '../security/capabilities.js';
import { newTestKey } from '../security/test-tokens.js';
import { createWorld, type World } from '../test-support/world.js';
import {
  createCommandPipeline,
  lockRows,
  versionMatches,
  type CommandPipeline,
  type CommandSpec,
} from './command-pipeline.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let w: World;
let pipeline: CommandPipeline;
const retries: { code: string; attempt: number }[] = [];

function must<T>(v: T | null | undefined, what = 'value'): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

type Relabel = {
  commandId: string;
  campaignId: string;
  expectedVersion?: string;
  payload: {
    tokenIds: string[];
    label: string;
    holdMs?: number;
    failAfterWrite?: 'throw' | 'reject' | 'serialization-once' | 'check-violation';
  };
};

let attempts = 0;
let serializationThrown = false;

/** TEST-ONLY command: relabel tokens; DM-only; `expectedVersion` = first token's version. */
const relabel: CommandSpec<Relabel, { labels: string[] }> = {
  type: 'test.relabel',
  eventType: 'test.relabelled',
  allowed: (a) => can(a, 'scenes.manage'),
  denied: { message: 'No.', targetType: 'token', targetId: (c) => c.payload.tokenIds[0] ?? null },
  async execute({ tx, cmd }) {
    attempts += 1;
    const rows = await lockRows<{ id: string; version: string }>(
      tx,
      'tokens',
      cmd.campaignId,
      cmd.payload.tokenIds,
      'id, version::text',
    );
    if (rows.size !== new Set(cmd.payload.tokenIds).size) {
      return { reject: 'NOT_FOUND', message: 'Not found.' };
    }
    const first = must(rows.get(must(cmd.payload.tokenIds[0]).toLowerCase()));
    if (!versionMatches(first.version, cmd.expectedVersion)) {
      return { reject: 'STALE_VERSION', message: 'Stale.' };
    }
    if (cmd.payload.holdMs) await new Promise((r) => setTimeout(r, cmd.payload.holdMs));
    for (const id of rows.keys()) {
      await tx.query(`UPDATE tokens SET label = $2, version = version + 1 WHERE id = $1`, [
        id,
        cmd.payload.label,
      ]);
    }
    const f = cmd.payload.failAfterWrite;
    if (f === 'throw') throw new Error('boom after write');
    if (f === 'reject') return { reject: 'VALIDATION_FAILED', message: 'Rejected after write.' };
    if (f === 'check-violation') throw Object.assign(new Error('check'), { code: '23514' });
    if (f === 'serialization-once' && !serializationThrown) {
      serializationThrown = true;
      throw Object.assign(new Error('serialization'), { code: '40001' });
    }
    return {
      event: { sceneId: null, payload: { tokenIds: [...rows.keys()], label: cmd.payload.label } },
      data: { labels: [cmd.payload.label] },
      resourceVersion: Number(first.version) + 1,
    };
  },
};

const A = () => w.campaigns.A.id;
const cmd = (tokenIds: string[], label: string, extra: Partial<Relabel> = {}): Relabel => ({
  commandId: randomUUID(),
  campaignId: A(),
  ...extra,
  payload: { tokenIds, label, ...extra.payload },
});
const run = (c: Relabel, who: keyof World['people'] = 'alice') =>
  pipeline.run(relabel, w.people[who].profileId, c);

async function scalar(sql: string, args: unknown[]): Promise<string> {
  return must((await pool.query<{ v: string }>(sql, args)).rows[0]).v;
}
const stateVersion = async () =>
  Number(
    await scalar(`SELECT state_version::text AS v FROM campaign_state WHERE campaign_id = $1`, [
      A(),
    ]),
  );
const events = async () =>
  (
    await pool.query<{ state_version: string; event_type: string; payload: unknown }>(
      `SELECT state_version::text, event_type, payload FROM game_events WHERE campaign_id = $1 ORDER BY game_events.state_version`,
      [A()],
    )
  ).rows;
const receipts = async () =>
  Number(
    await scalar(`SELECT count(*)::text AS v FROM command_receipts WHERE campaign_id = $1`, [A()]),
  );
const tokenRow = async (id: string) =>
  must(
    (
      await pool.query<{ label: string; version: string }>(
        `SELECT label, version::text FROM tokens WHERE id = $1`,
        [id],
      )
    ).rows[0],
  );

let t1 = '';
let t2 = '';

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  pipeline = createCommandPipeline(pool, { onRetry: (i) => retries.push(i) });
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key);
  retries.length = 0;
  attempts = 0;
  serializationThrown = false;
  const scene = must(
    (
      await pool.query<{ id: string }>(
        `INSERT INTO scenes (campaign_id, name, width_px, height_px) VALUES ($1, 'S', 500, 500) RETURNING id`,
        [A()],
      )
    ).rows[0],
  ).id;
  const layer = must(
    (
      await pool.query<{ id: string }>(
        `INSERT INTO scene_layers (campaign_id, scene_id, layer_key, sort_order, default_visibility) VALUES ($1, $2, 'tokens', 20, 'party') RETURNING id`,
        [A(), scene],
      )
    ).rows[0],
  ).id;
  const tok = async () =>
    must(
      (
        await pool.query<{ id: string }>(
          `INSERT INTO tokens (campaign_id, scene_id, layer_id, label) VALUES ($1, $2, $3, 'start') RETURNING id`,
          [A(), scene, layer],
        )
      ).rows[0],
    ).id;
  t1 = await tok();
  t2 = await tok();
});
afterAll(async () => {
  if (w) await w.cleanup();
  await pool.end();
});

describe('one commit = one version, one event, one receipt (T2.33)', () => {
  it('applies the write, bumps state_version once, stores the event and receipt', async () => {
    const before = await stateVersion();
    const r = await run(cmd([t1], 'goblin'));
    expect(r).toMatchObject({
      kind: 'applied',
      committedVersion: before + 1,
      resourceVersion: 1,
      wasDuplicate: false,
      data: { labels: ['goblin'] },
    });
    expect(await stateVersion()).toBe(before + 1);
    expect(await tokenRow(t1)).toEqual({ label: 'goblin', version: '1' });
    const ev = await events();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      state_version: String(before + 1),
      event_type: 'test.relabelled',
      payload: { schemaVersion: 1, tokenIds: [t1], label: 'goblin' },
    });
    expect(await receipts()).toBe(1);
  });

  it('25 concurrent commands get contiguous, unique versions with one event each', async () => {
    const before = await stateVersion();
    const outs = await Promise.all(
      Array.from({ length: 25 }, (_, i) => run(cmd([i % 2 ? t1 : t2], `l${i}`))),
    );
    const versions = outs
      .map((o) => (o.kind === 'applied' ? o.committedVersion : -1))
      .sort((a, b) => a - b);
    expect(versions).toEqual(Array.from({ length: 25 }, (_, i) => before + 1 + i));
    expect((await events()).map((e) => Number(e.state_version))).toEqual(versions);
    expect(await receipts()).toBe(25);
    expect(Number((await tokenRow(t1)).version) + Number((await tokenRow(t2)).version)).toBe(25);
  });
});

describe('idempotency (T2.33, REALTIME §9.1)', () => {
  it('six concurrent copies of one command apply exactly once', async () => {
    const c = cmd([t1], 'once', { payload: { tokenIds: [t1], label: 'once', holdMs: 30 } });
    const before = await stateVersion();
    const outs = await Promise.all(Array.from({ length: 6 }, () => run(c)));
    for (const o of outs)
      expect(o).toMatchObject({ kind: 'applied', committedVersion: before + 1 });
    expect(outs.filter((o) => o.kind === 'applied' && !o.wasDuplicate)).toHaveLength(1);
    const dup = outs.find((o) => o.kind === 'applied' && o.wasDuplicate);
    expect(dup).toMatchObject({ data: { labels: ['once'] }, resourceVersion: 1 });
    expect(await tokenRow(t1)).toEqual({ label: 'once', version: '1' });
    expect(await events()).toHaveLength(1);
  });

  it('a reused commandId with another body or another command type is refused', async () => {
    const c = cmd([t1], 'first');
    await run(c);
    expect(await run({ ...c, payload: { tokenIds: [t1], label: 'second' } })).toMatchObject({
      kind: 'rejected',
      code: 'INVALID_PAYLOAD',
    });
    const other: CommandSpec<Relabel, { labels: string[] }> = { ...relabel, type: 'test.other' };
    expect(await pipeline.run(other, w.people.alice.profileId, c)).toMatchObject({
      kind: 'rejected',
      code: 'INVALID_PAYLOAD',
    });
    // Another person may use the same id: receipts are per person.
    await w.grant('A', 'carmen', ['scene.manage']);
    expect(await run(c, 'carmen')).toMatchObject({ kind: 'applied', wasDuplicate: false });
  });

  it('a duplicate is re-authorized first: a removed member gets NOT_FOUND, not the old result', async () => {
    await w.grant('A', 'carmen', ['scene.manage']);
    const c = cmd([t1], 'by carmen');
    expect(await run(c, 'carmen')).toMatchObject({ kind: 'applied' });
    await pool.query(
      `UPDATE campaign_members SET is_active = false WHERE campaign_id = $1 AND profile_id = $2`,
      [A(), w.people.carmen.profileId],
    );
    expect(await run(c, 'carmen')).toMatchObject({ kind: 'rejected', code: 'NOT_FOUND' });
  });
});

describe('versions and rollback (T2.33)', () => {
  it('a stale resource version is refused and nothing is written', async () => {
    await run(cmd([t1], 'v1'));
    const before = await stateVersion();
    expect(await run(cmd([t1], 'stale', { expectedVersion: '0' }))).toMatchObject({
      kind: 'rejected',
      code: 'STALE_VERSION',
    });
    expect(await run(cmd([t1], 'fresh', { expectedVersion: '1' }))).toMatchObject({
      kind: 'applied',
      resourceVersion: 2,
    });
    expect(await stateVersion()).toBe(before + 1);
    expect((await tokenRow(t1)).label).toBe('fresh');
  });

  it('a throw or a rejection AFTER writing rolls everything back', async () => {
    const before = await stateVersion();
    await expect(
      run(cmd([t1], 'x', { payload: { tokenIds: [t1], label: 'x', failAfterWrite: 'throw' } })),
    ).rejects.toThrow('boom after write');
    expect(
      await run(
        cmd([t1], 'y', { payload: { tokenIds: [t1], label: 'y', failAfterWrite: 'reject' } }),
      ),
    ).toMatchObject({ kind: 'rejected', code: 'VALIDATION_FAILED' });
    expect(await tokenRow(t1)).toEqual({ label: 'start', version: '0' });
    expect(await stateVersion()).toBe(before);
    expect(await events()).toHaveLength(0);
    expect(await receipts()).toBe(0);
  });

  it('only serialization failures and deadlocks are retried; the effect still applies once', async () => {
    const r = await run(
      cmd([t1], 'retry', {
        payload: { tokenIds: [t1], label: 'retry', failAfterWrite: 'serialization-once' },
      }),
    );
    expect(r).toMatchObject({ kind: 'applied', resourceVersion: 1 });
    expect(retries).toEqual([{ type: 'test.relabel', code: '40001', attempt: 1 }]);
    expect(await tokenRow(t1)).toEqual({ label: 'retry', version: '1' });
    expect(await events()).toHaveLength(1);

    attempts = 0;
    await expect(
      run(
        cmd([t1], 'c', {
          payload: { tokenIds: [t1], label: 'c', failAfterWrite: 'check-violation' },
        }),
      ),
    ).rejects.toThrow('check');
    expect(attempts).toBe(1); // not retried
  });
});

describe('locks (T2.33)', () => {
  it('opposite id orders never deadlock — against other commands or a raw ascending-order transaction', async () => {
    const sqlErrors: string[] = [];
    const raw = async () => {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const [lo, hi] = [t1, t2].sort();
        await c.query(`SELECT 1 FROM tokens WHERE id = $1 FOR UPDATE`, [lo]);
        await new Promise((r) => setTimeout(r, 20));
        await c.query(`SELECT 1 FROM tokens WHERE id = $1 FOR UPDATE`, [hi]);
        await c.query('COMMIT');
      } catch (e) {
        sqlErrors.push((e as { code?: string }).code ?? 'unknown');
        await c.query('ROLLBACK');
      } finally {
        c.release();
      }
    };
    const work: Promise<unknown>[] = [];
    for (let i = 0; i < 8; i += 1) {
      work.push(raw());
      work.push(
        run(
          cmd(i % 2 ? [t2, t1] : [t1, t2], `x${i}`, {
            payload: { tokenIds: i % 2 ? [t2, t1] : [t1, t2], label: `x${i}`, holdMs: 10 },
          }),
        ),
      );
    }
    await Promise.all(work);
    expect(sqlErrors).toEqual([]);
    expect(retries).toEqual([]);
    expect(await events()).toHaveLength(8);
  });

  it('lockRows refuses unknown tables and never returns another campaign’s rows', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await expect(lockRows(c, 'campaign_members', A(), [t1])).rejects.toThrow(/not lockable/);
      await c.query('ROLLBACK');
      await c.query('BEGIN');
      const other = await lockRows(c, 'tokens', w.campaigns.B.id, [t1, t2]);
      expect(other.size).toBe(0);
      const mine = await lockRows(c, 'tokens', A(), [t2.toUpperCase(), t1, t1]);
      expect([...mine.keys()]).toEqual([t1, t2].sort());
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }
    expect(versionMatches(3, undefined)).toBe(true);
    expect(versionMatches(3, '3')).toBe(true);
    expect(versionMatches('3', '4')).toBe(false);
  });
});

describe('access (T2.33)', () => {
  it('non-members NOT_FOUND; members without permission FORBIDDEN + audited; archived READ_ONLY', async () => {
    const c = cmd([t1], 'nope');
    expect(await run(c, 'erin')).toMatchObject({ kind: 'rejected', code: 'NOT_FOUND' });
    for (const who of ['bob', 'drew', 'carmen'] as const) {
      expect(await run(cmd([t1], 'nope'), who)).toMatchObject({
        kind: 'rejected',
        code: 'FORBIDDEN',
      });
    }
    expect(
      Number(
        await scalar(
          `SELECT count(*)::text AS v FROM audit_log WHERE campaign_id = $1 AND action = 'test.relabel' AND outcome = 'denied' AND target_id = $2`,
          [A(), t1],
        ),
      ),
    ).toBe(3);
    await pool.query(`UPDATE campaigns SET status = 'archived' WHERE id = $1`, [A()]);
    expect(await run(cmd([t1], 'arch'))).toMatchObject({ kind: 'rejected', code: 'READ_ONLY' });
    expect(await events()).toHaveLength(0);
    expect(attempts).toBe(0); // execute never ran for any refused caller
  });
});
