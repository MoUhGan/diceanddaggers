/**
 * T2.05 — player-character create/list/load/update (API_CONTRACTS.md §8.0) against real
 * PostgreSQL: ownership, full-vs-summary views, campaign isolation, server-only fields,
 * If-Match versions, idempotent create, campaign settings and status locks.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CharacterListResponse, CharacterResponse, noGrants } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let w: World;
const A = () => w.campaigns.A.id;
const B = () => w.campaigns.B.id;
const pid = (who: IdentityName) => w.people[who].profileId;

type Opts = { body?: unknown; headers?: Record<string, string> };
const call = (who: IdentityName, method: 'GET' | 'POST' | 'PATCH', url: string, o: Opts = {}) =>
  w.as(app, who, method, url, o);

async function create(who: IdentityName, body: unknown, campaignId = A(), idem = randomUUID()) {
  return call(who, 'POST', `/api/campaigns/${campaignId}/actors`, {
    body,
    headers: { 'idempotency-key': idem },
  });
}
const sheetOf = (r: { json(): unknown }) => {
  const d = CharacterResponse.parse(r.json()).data;
  if (d.view !== 'full') throw new Error('expected a full sheet');
  return d.sheet;
};
const patch = (who: IdentityName, id: string, version: number | null, changes: unknown) =>
  call(who, 'PATCH', `/api/campaigns/${A()}/actors/${id}`, {
    body: { changes },
    headers: version === null ? {} : { 'if-match': `"${version}"` },
  });
const row = async (id: string) =>
  (
    await pool.query<{
      creation_status: string;
      owner_profile_id: string;
      version: string;
      sheet_data: Record<string, unknown>;
      level: number | null;
    }>(
      `SELECT creation_status, owner_profile_id, version::text, sheet_data, level FROM actors WHERE id = $1`,
      [id],
    )
  ).rows[0];
const setCharacters = (settings: Record<string, boolean | string>) =>
  pool.query(
    `UPDATE campaigns SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{characters}',
       COALESCE(settings->'characters', '{}'::jsonb) || $2::jsonb) WHERE id = $1`,
    [A(), JSON.stringify(settings)],
  );
const grantCoDm = (grant: string) =>
  pool.query(
    `UPDATE campaign_members SET permissions = $3 WHERE campaign_id = $1 AND profile_id = $2`,
    [
      A(),
      pid('carmen'),
      JSON.stringify({ schemaVersion: 1, grants: { ...noGrants(), [grant]: true } }),
    ],
  );
const denials = async (action: string) =>
  Number(
    (
      await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_log WHERE campaign_id = $1 AND action = $2 AND outcome = 'denied'`,
        [A(), action],
      )
    ).rows[0]?.n,
  );

const SECRET = 'the-secret-backstory-canary';
const FULL = {
  name: 'Wren',
  classLabel: 'Ranger',
  speciesLabel: 'Elf',
  backgroundLabel: 'Outlander',
  level: 3,
  abilityScores: { str: 10, dex: 16, con: 12, int: 11, wis: 14, cha: 8 },
  hpMax: 24,
  hpCurrent: 20,
  tempHp: 0,
  armorClass: 15,
  speed: { walk: 35 },
  size: 'medium',
  appearance: 'Green cloak',
  backstory: SECRET,
};

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  app = await buildFullApp(env, pool, key);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key);
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await pool.end();
});

describe('create (T2.05)', () => {
  it('a player creates a draft they own; every field round-trips; replay is idempotent', async () => {
    const idem = randomUUID();
    const r = await create('bob', FULL, A(), idem);
    expect(r.statusCode).toBe(201);
    expect(r.headers.etag).toBe('"0"');
    const s = sheetOf(r);
    expect(s).toMatchObject({
      ...FULL,
      ownerProfileId: pid('bob'),
      ownerDisplayName: 'Bob',
      status: 'draft',
      completenessProfile: 'tabletop-basic-v1',
      submittedRevision: null,
      version: 0,
      isSelected: false,
      latestReview: null,
    });
    expect(s.speed).toEqual({ walk: 35, fly: null, swim: null, climb: null, burrow: null });

    const again = await create('bob', FULL, A(), idem);
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(sheetOf(again).id).toBe(s.id);
    const other = await create('bob', { ...FULL, name: 'Other' }, A(), idem);
    expect(other.statusCode).toBe(422);
    expect(
      Number(
        (
          await pool.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM actors WHERE campaign_id = $1 AND kind = 'pc'`,
            [A()],
          )
        ).rows[0]?.n,
      ),
    ).toBe(1);
  });

  it('only a name is needed to start; missing key → 400; bad values → 422', async () => {
    const r = await create('bob', { name: 'Just a name' });
    expect(r.statusCode).toBe(201);
    expect(sheetOf(r)).toMatchObject({ level: null, hpMax: 1, hpCurrent: 1, classLabel: null });
    const noKey = await call('bob', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'x' },
    });
    expect(noKey.statusCode).toBe(400);
    for (const bad of [
      {},
      { name: '' },
      { name: 'x'.repeat(81) },
      { name: 'x', level: 0 },
      { name: 'x', abilityScores: { str: 31 } },
      { name: 'x', abilityScores: { luck: 10 } },
      { name: 'x', size: 'colossal' },
      { name: 'x', hpMax: 5, hpCurrent: 6 },
    ]) {
      expect((await create('bob', bad)).statusCode, JSON.stringify(bad)).toBe(422);
    }
  });

  it('server-only fields are refused, never stored', async () => {
    for (const forged of [
      { creationStatus: 'approved' },
      { status: 'approved' },
      { ownerProfileId: pid('alice') },
      { kind: 'npc' },
      { version: 7 },
      { creationProfile: 'freeform-minimal-v1' },
      { submittedRevision: 0 },
      { selected: true },
      { campaignId: B() },
    ]) {
      const r = await create('bob', { name: 'Forger', ...forged });
      expect(r.statusCode, JSON.stringify(forged)).toBe(422);
    }
    const n = await pool.query(`SELECT 1 FROM actors WHERE campaign_id = $1 AND name = 'Forger'`, [
      A(),
    ]);
    expect(n.rowCount).toBe(0);
  });

  it('settings and roles: no creation when disabled (DM still can), spectators never, one-PC rule', async () => {
    expect((await create('drew', { name: 'Spectating' })).statusCode).toBe(403);
    await setCharacters({ creationAllowed: false });
    expect((await create('bob', { name: 'Blocked' })).statusCode).toBe(403);
    expect(await denials('character.create')).toBe(2);
    expect((await create('alice', { name: 'DM pre-gen' })).statusCode).toBe(201);
    await setCharacters({ creationAllowed: true, allowMultiplePlayerCharacters: false });
    expect((await create('bob', { name: 'First' })).statusCode).toBe(201);
    const second = await create('bob', { name: 'Second' });
    expect(second.statusCode).toBe(409);
    expect((await create('erin', { name: 'Outsider' })).statusCode).toBe(404);
  });

  it('an archived campaign refuses new characters', async () => {
    await pool.query(`UPDATE campaigns SET status = 'archived' WHERE id = $1`, [A()]);
    expect((await create('bob', { name: 'Late' })).statusCode).toBe(409);
  });
});

describe('who sees what (T2.05, D-4)', () => {
  it('owner and DM get the full sheet; co-DM without grant, other players and spectators the summary; outsiders 404', async () => {
    const s = sheetOf(await create('bob', FULL));
    const url = `/api/campaigns/${A()}/actors/${s.id}`;

    for (const who of ['bob', 'alice'] as const) {
      const r = await call(who, 'GET', url);
      expect(r.statusCode, who).toBe(200);
      expect(r.headers.etag).toBe('"0"');
      expect(CharacterResponse.parse(r.json()).data.view, who).toBe('full');
    }
    for (const who of ['carmen', 'drew'] as const) {
      const r = await call(who, 'GET', url);
      expect(r.statusCode, who).toBe(200);
      expect(r.headers.etag).toBeUndefined();
      expect(CharacterResponse.parse(r.json()).data).toEqual({
        view: 'summary',
        summary: {
          id: s.id,
          ownerProfileId: pid('bob'),
          ownerDisplayName: 'Bob',
          name: 'Wren',
          portraitAssetId: null,
          healthBand: 'healthy',
        },
      });
      expect(r.body, who).not.toContain(SECRET);
      expect(r.body, who).not.toContain('Ranger');
    }
    await grantCoDm('actor.manage_all');
    expect(CharacterResponse.parse((await call('carmen', 'GET', url)).json()).data.view).toBe(
      'full',
    );

    // Outsiders and other campaigns: indistinguishable 404.
    expect((await call('erin', 'GET', url)).statusCode).toBe(404);
    expect((await call('alice', 'GET', `/api/campaigns/${B()}/actors/${s.id}`)).statusCode).toBe(
      404,
    );
    expect(
      (await call('bob', 'GET', `/api/campaigns/${A()}/actors/${randomUUID()}`)).statusCode,
    ).toBe(404);
  });

  it('the list: own sheets full, others as summaries, retired hidden from others; ?kind other than pc → 400', async () => {
    const mine = sheetOf(await create('bob', FULL));
    const dms = sheetOf(await create('alice', { name: 'DM pre-gen', backstory: SECRET }));
    await pool.query(`UPDATE actors SET creation_status = 'retired' WHERE id = $1`, [dms.id]);
    const list = (who: IdentityName) =>
      call(who, 'GET', `/api/campaigns/${A()}/actors?kind=pc`).then((r) => {
        expect(r.statusCode).toBe(200);
        return { body: r.body, data: CharacterListResponse.parse(r.json()).data };
      });
    const bob = await list('bob');
    expect(bob.data.map((e) => e.view)).toEqual(['full']); // alice's retired PC is not listed
    const drew = await list('drew');
    expect(drew.data).toEqual([
      expect.objectContaining({
        view: 'summary',
        summary: expect.objectContaining({ id: mine.id }),
      }),
    ]);
    expect(drew.body).not.toContain(SECRET);
    const alice = await list('alice');
    expect(alice.data.map((e) => e.view)).toEqual(['full', 'full']);
    expect((await call('erin', 'GET', `/api/campaigns/${A()}/actors?kind=pc`)).statusCode).toBe(
      404,
    );
    expect((await call('bob', 'GET', `/api/campaigns/${A()}/actors?kind=npc`)).statusCode).toBe(
      400,
    );
    // The token picker (no ?kind) is unchanged: managers only.
    expect((await call('bob', 'GET', `/api/campaigns/${A()}/actors`)).statusCode).toBe(403);
  });

  it('health bands carry no numbers', async () => {
    const s = sheetOf(await create('bob', { name: 'Hurt', hpMax: 20, hpCurrent: 10 }));
    const band = async () => {
      const d = CharacterResponse.parse(
        (await call('drew', 'GET', `/api/campaigns/${A()}/actors/${s.id}`)).json(),
      ).data;
      return d.view === 'summary' ? d.summary.healthBand : null;
    };
    expect(await band()).toBe('wounded');
    await pool.query(`UPDATE actors SET hp_current = 0 WHERE id = $1`, [s.id]);
    expect(await band()).toBe('down');
  });
});

describe('update (T2.05)', () => {
  it('If-Match: missing → 428, stale → 412; partial objects merge; other sheet_data is kept', async () => {
    const s = sheetOf(await create('bob', FULL));
    await pool.query(
      `UPDATE actors SET sheet_data = sheet_data || '{"phase3":{"keep":"me"}}'::jsonb WHERE id = $1`,
      [s.id],
    );
    expect((await patch('bob', s.id, null, { level: 4 })).statusCode).toBe(428);
    expect((await patch('bob', s.id, 9, { level: 4 })).statusCode).toBe(412);
    const r = await patch('bob', s.id, 0, {
      level: 4,
      abilityScores: { str: 12 },
      speed: { fly: 30 },
      classLabel: '',
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers.etag).toBe('"1"');
    const after = sheetOf(r);
    expect(after).toMatchObject({ level: 4, version: 1, classLabel: null, speciesLabel: 'Elf' });
    expect(after.abilityScores).toMatchObject({ str: 12, dex: 16 });
    expect(after.speed).toMatchObject({ walk: 35, fly: 30 });
    expect((await row(s.id))?.sheet_data.phase3).toEqual({ keep: 'me' });
    // A second tab still holding version 0 cannot overwrite.
    expect((await patch('bob', s.id, 0, { name: 'Overwrite' })).statusCode).toBe(412);
    expect((await patch('bob', s.id, 1, { hpCurrent: 99 })).statusCode).toBe(422);
  });

  it('only the owner, the DM and a co-DM with actor.manage_all may write; denials are audited', async () => {
    const s = sheetOf(await create('bob', FULL));
    for (const who of ['carmen', 'drew'] as const) {
      expect((await patch(who, s.id, 0, { name: 'Hijack' })).statusCode, who).toBe(403);
    }
    expect(await denials('character.update')).toBe(2);
    expect((await patch('erin', s.id, 0, { name: 'Hijack' })).statusCode).toBe(404);
    expect(
      (
        await w.as(app, 'alice', 'PATCH', `/api/campaigns/${B()}/actors/${s.id}`, {
          body: { changes: { name: 'Hijack' } },
          headers: { 'if-match': '"0"' },
        })
      ).statusCode,
    ).toBe(404);
    expect((await row(s.id))?.version).toBe('0');
    expect((await patch('alice', s.id, 0, { hpCurrent: 5 })).statusCode).toBe(200);
    await grantCoDm('actor.manage_all');
    expect((await patch('carmen', s.id, 1, { tempHp: 3 })).statusCode).toBe(200);
  });

  it('server-only fields are refused in a patch, and the row is unchanged', async () => {
    const s = sheetOf(await create('bob', FULL));
    for (const forged of [
      { creationStatus: 'approved' },
      { ownerProfileId: pid('drew') },
      { kind: 'npc' },
      { submittedRevision: 0 },
      { latestReview: { decision: 'approve' } },
    ]) {
      expect((await patch('bob', s.id, 0, forged)).statusCode, JSON.stringify(forged)).toBe(422);
    }
    const unchanged = await row(s.id);
    expect(unchanged).toMatchObject({
      creation_status: 'draft',
      owner_profile_id: pid('bob'),
      version: '0',
    });
  });

  it('status locks: no owner edits while awaiting review, rejected or retired; the DM may still edit', async () => {
    const s = sheetOf(await create('bob', FULL));
    let v = 0;
    for (const status of ['pending_review', 'rejected', 'retired']) {
      await pool.query(`UPDATE actors SET creation_status = $2 WHERE id = $1`, [s.id, status]);
      expect((await patch('bob', s.id, v, { level: 5 })).statusCode, status).toBe(409);
      expect((await patch('alice', s.id, v, { tempHp: v + 1 })).statusCode, status).toBe(200);
      v += 1;
    }
  });

  it('re-review after a major edit: a required field sends an approved PC back to draft; others do not', async () => {
    const s = sheetOf(await create('bob', FULL));
    await pool.query(`UPDATE actors SET creation_status = 'approved' WHERE id = $1`, [s.id]);
    expect(sheetOf(await patch('bob', s.id, 0, { level: 4 })).status).toBe('approved'); // setting OFF
    await setCharacters({ requireReviewAfterMajorEdit: true });
    expect(sheetOf(await patch('bob', s.id, 1, { backstory: 'More words' })).status).toBe(
      'approved',
    );
    expect(sheetOf(await patch('bob', s.id, 2, { tempHp: 4 })).status).toBe('approved');
    expect(sheetOf(await patch('bob', s.id, 3, { abilityScores: { cha: 9 } })).status).toBe(
      'draft',
    );
  });

  it('an archived campaign is read-only', async () => {
    const s = sheetOf(await create('bob', FULL));
    await pool.query(`UPDATE campaigns SET status = 'archived' WHERE id = $1`, [A()]);
    expect((await patch('bob', s.id, 0, { level: 4 })).statusCode).toBe(409);
    expect((await call('bob', 'GET', `/api/campaigns/${A()}/actors/${s.id}`)).statusCode).toBe(200);
  });
});

describe('submit / mark ready (T2.10)', () => {
  const submit = (who: IdentityName, id: string, version: number | null, body?: unknown) =>
    call(who, 'POST', `/api/campaigns/${A()}/actors/${id}/submit`, {
      ...(body !== undefined ? { body } : {}),
      headers: version === null ? {} : { 'if-match': `"${version}"` },
    });
  const audits = async (outcome: string) =>
    Number(
      (
        await pool.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM audit_log WHERE campaign_id = $1 AND action = 'character.submit' AND outcome = $2`,
          [A(), outcome],
        )
      ).rows[0]?.n,
    );

  it('an incomplete sheet is refused with every missing field, and nothing changes', async () => {
    const s = sheetOf(await create('bob', { name: 'Half done', classLabel: 'Bard' }));
    const r = await submit('bob', s.id, 0);
    expect(r.statusCode).toBe(422);
    const fields = (r.json() as { error: { details: { field: string }[] } }).error.details.map(
      (d) => d.field,
    );
    expect(fields).toEqual([
      'level',
      'abilityScores.str',
      'abilityScores.dex',
      'abilityScores.con',
      'abilityScores.int',
      'abilityScores.wis',
      'abilityScores.cha',
      'armorClass',
      'speed.walk',
    ]);
    expect(await row(s.id)).toMatchObject({ creation_status: 'draft', version: '0' });
  });

  it('approval OFF: a complete draft becomes ready; the revision is recorded; audited; no double submit', async () => {
    const s = sheetOf(await create('bob', FULL));
    expect((await submit('bob', s.id, null)).statusCode).toBe(428);
    expect((await submit('bob', s.id, 7)).statusCode).toBe(412);
    const r = await submit('bob', s.id, 0);
    expect(r.statusCode).toBe(200);
    expect(r.headers.etag).toBe('"1"');
    expect(sheetOf(r)).toMatchObject({ status: 'ready', version: 1, submittedRevision: 1 });
    expect(await audits('success')).toBe(1);
    const again = await submit('bob', s.id, 1);
    expect(again.statusCode).toBe(409);
  });

  it('approval ON: it waits for review, and the owner can no longer edit it', async () => {
    await setCharacters({ approvalRequired: true });
    const s = sheetOf(await create('bob', FULL));
    // A forged body changes nothing: the server decides the next status.
    const r = await submit('bob', s.id, 0, { creationStatus: 'approved', status: 'approved' });
    expect(sheetOf(r).status).toBe('pending_review');
    expect((await patch('bob', s.id, 1, { level: 9 })).statusCode).toBe(409);
    expect((await submit('bob', s.id, 1)).statusCode).toBe(409);
  });

  it('changes requested → fix → submit again', async () => {
    const s = sheetOf(await create('bob', FULL));
    await pool.query(`UPDATE actors SET creation_status = 'changes_requested' WHERE id = $1`, [
      s.id,
    ]);
    const fixed = sheetOf(await patch('bob', s.id, 0, { backstory: 'Now with more detail.' }));
    expect(sheetOf(await submit('bob', s.id, fixed.version)).status).toBe('ready');
  });

  it('only the owner submits: the DM and others are refused (audited), outsiders get 404', async () => {
    const s = sheetOf(await create('bob', FULL));
    for (const who of ['alice', 'carmen', 'drew'] as const) {
      expect((await submit(who, s.id, 0)).statusCode, who).toBe(403);
    }
    expect(await audits('denied')).toBe(3);
    expect((await submit('erin', s.id, 0)).statusCode).toBe(404);
    expect(
      (
        await w.as(app, 'alice', 'POST', `/api/campaigns/${B()}/actors/${s.id}/submit`, {
          headers: { 'if-match': '"0"' },
        })
      ).statusCode,
    ).toBe(404);
    expect(await row(s.id)).toMatchObject({ creation_status: 'draft', version: '0' });
  });

  it('the freeform rule needs only a name', async () => {
    await setCharacters({ completenessProfile: 'freeform-minimal-v1' });
    const s = sheetOf(await create('bob', { name: 'Just a name' }));
    expect(s.completenessProfile).toBe('freeform-minimal-v1'); // copied at creation
    expect(sheetOf(await submit('bob', s.id, 0)).status).toBe('ready');
  });

  it('an archived campaign refuses submissions', async () => {
    const s = sheetOf(await create('bob', FULL));
    await pool.query(`UPDATE campaigns SET status = 'archived' WHERE id = $1`, [A()]);
    expect((await submit('bob', s.id, 0)).statusCode).toBe(409);
  });
});

describe('readiness rule setting (T2.08)', () => {
  const submit = (id: string, version: number) =>
    call('bob', 'POST', `/api/campaigns/${A()}/actors/${id}/submit`, {
      headers: { 'if-match': `"${version}"` },
    });
  const campaign = async (who: IdentityName) => {
    const r = await call(who, 'GET', `/api/campaigns/${A()}`);
    return (
      r.json() as { data: { version: number; settings: { characters: Record<string, unknown> } } }
    ).data;
  };
  const setRule = async (who: IdentityName, completenessProfile: string) => {
    const c = await campaign('alice');
    return w.as(app, who, 'PATCH', `/api/campaigns/${A()}`, {
      body: { settings: { characters: { completenessProfile } } },
      headers: { 'if-match': `"${c.version}"` },
    });
  };

  it('the owner sets it through the campaign settings; others cannot; unknown rules are refused', async () => {
    expect((await campaign('bob')).settings.characters.completenessProfile).toBe(
      'tabletop-basic-v1',
    );
    expect((await setRule('alice', 'freeform-minimal-v1')).statusCode).toBe(200);
    const after = await campaign('bob');
    expect(after.settings.characters).toMatchObject({
      completenessProfile: 'freeform-minimal-v1',
      creationAllowed: true, // other rules untouched
    });
    expect((await setRule('carmen', 'tabletop-basic-v1')).statusCode).toBe(403);
    expect((await setRule('bob', 'tabletop-basic-v1')).statusCode).toBe(403);
    expect((await setRule('alice', 'anything-goes')).statusCode).toBe(422);
    expect((await campaign('alice')).settings.characters.completenessProfile).toBe(
      'freeform-minimal-v1',
    );
  });

  it('a rule loosened after creation applies at submit, and is recorded on the character', async () => {
    const s = sheetOf(await create('bob', { name: 'Only a name' })); // created under tabletop
    expect(s.completenessProfile).toBe('tabletop-basic-v1');
    expect((await submit(s.id, 0)).statusCode).toBe(422);
    await setCharacters({ completenessProfile: 'freeform-minimal-v1' });
    const r = sheetOf(await submit(s.id, 0));
    expect(r).toMatchObject({ status: 'ready', completenessProfile: 'freeform-minimal-v1' });
  });

  it('a rule tightened after creation applies at submit too', async () => {
    await setCharacters({ completenessProfile: 'freeform-minimal-v1' });
    const s = sheetOf(await create('bob', { name: 'Only a name' }));
    await setCharacters({ completenessProfile: 'tabletop-basic-v1' });
    const r = await submit(s.id, 0);
    expect(r.statusCode).toBe(422);
    expect(await row(s.id)).toMatchObject({ creation_status: 'draft', version: '0' });
  });
});

describe('select a character for play (T2.09)', () => {
  const select = (who: IdentityName, id: string, campaignId = A()) =>
    call(who, 'POST', `/api/campaigns/${campaignId}/actors/${id}/select`);
  const selected = async (who: IdentityName) =>
    (
      await pool.query<{ s: string | null }>(
        `SELECT selected_actor_id AS s FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2`,
        [A(), pid(who)],
      )
    ).rows[0]?.s ?? null;
  const selections = async () =>
    Number(
      (
        await pool.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM audit_log WHERE campaign_id = $1 AND action = 'character.select' AND outcome = 'success'`,
          [A()],
        )
      ).rows[0]?.n,
    );

  it('one selected character per player: choosing another switches; status and version never change', async () => {
    const a = sheetOf(await create('bob', { name: 'First' }));
    const b = sheetOf(await create('bob', FULL));
    const r = await select('bob', a.id);
    expect(r.statusCode).toBe(200);
    expect(sheetOf(r)).toMatchObject({ isSelected: true, status: 'draft', version: 0 });
    expect(await selected('bob')).toBe(a.id);

    expect(sheetOf(await select('bob', b.id))).toMatchObject({ isSelected: true, version: 0 });
    expect(await selected('bob')).toBe(b.id);
    const list = CharacterListResponse.parse(
      (await call('bob', 'GET', `/api/campaigns/${A()}/actors?kind=pc`)).json(),
    ).data.flatMap((e) => (e.view === 'full' ? [[e.sheet.name, e.sheet.isSelected]] : []));
    expect(Object.fromEntries(list)).toEqual({ First: false, Wren: true });

    // Selecting the same one again changes nothing and is not re-audited.
    const before = await selections();
    expect((await select('bob', b.id)).statusCode).toBe(200);
    expect(await selections()).toBe(before);
    expect(before).toBe(2);
  });

  it('rejected and retired characters cannot be chosen', async () => {
    const s = sheetOf(await create('bob', FULL));
    for (const status of ['rejected', 'retired']) {
      await pool.query(`UPDATE actors SET creation_status = $2 WHERE id = $1`, [s.id, status]);
      expect((await select('bob', s.id)).statusCode, status).toBe(409);
    }
    expect(await selected('bob')).toBeNull();
  });

  it('only the owner chooses: others are refused (audited); outsiders and wrong campaign 404', async () => {
    const s = sheetOf(await create('bob', FULL));
    for (const who of ['alice', 'carmen', 'drew'] as const) {
      expect((await select(who, s.id)).statusCode, who).toBe(403);
    }
    expect((await select('erin', s.id)).statusCode).toBe(404);
    expect((await select('bob', s.id, B())).statusCode).toBe(404); // bob owns campaign B
    expect(await selected('bob')).toBeNull();
    expect(await selected('alice')).toBeNull();
  });

  it('two tabs choosing at once end with exactly one valid choice', async () => {
    const a = sheetOf(await create('bob', { name: 'Left' }));
    const b = sheetOf(await create('bob', { name: 'Right' }));
    const rs = await Promise.all([select('bob', a.id), select('bob', b.id), select('bob', a.id)]);
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect([a.id, b.id]).toContain(await selected('bob'));
  });

  it('a removed member cannot choose; an archived campaign refuses', async () => {
    const s = sheetOf(await create('bob', FULL));
    await pool.query(`UPDATE campaigns SET status = 'archived' WHERE id = $1`, [A()]);
    expect((await select('bob', s.id)).statusCode).toBe(409);
    await pool.query(`UPDATE campaigns SET status = 'active' WHERE id = $1`, [A()]);
    await pool.query(
      `UPDATE campaign_members SET is_active = false WHERE campaign_id = $1 AND profile_id = $2`,
      [A(), pid('bob')],
    );
    expect((await select('bob', s.id)).statusCode).toBe(404);
  });
});
