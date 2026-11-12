/**
 * T2.21 — concurrency and multiple-character tests against real PostgreSQL.
 *
 * Covers what the earlier suites did not: racing tabs/devices on one sheet, edits racing a
 * submit, simultaneous creates under the one-character rule, many drafts per player,
 * readiness settings flipped under a character, retiring the chosen character, a manager
 * edit landing while a review is open, and membership removed mid-burst. Every case proves
 * the final row matches exactly the requests that were accepted: no lost writes, no extra
 * characters, no approval of a revision the reviewer did not see.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CharacterReadinessResponse, CharacterResponse } from '@vtt/shared';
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
const pid = (who: IdentityName) => w.people[who].profileId;

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const call = (
  who: IdentityName,
  method: Method,
  url: string,
  o: { body?: unknown; headers?: Record<string, string> } = {},
) => w.as(app, who, method, url, o);
const base = () => `/api/campaigns/${A()}`;

const create = (who: IdentityName, body: unknown, idem = randomUUID()) =>
  call(who, 'POST', `${base()}/actors`, { body, headers: { 'idempotency-key': idem } });
const patch = (who: IdentityName, id: string, version: number, changes: unknown) =>
  call(who, 'PATCH', `${base()}/actors/${id}`, {
    body: { changes },
    headers: { 'if-match': `"${version}"` },
  });
const submit = (who: IdentityName, id: string, version: number) =>
  call(who, 'POST', `${base()}/actors/${id}/submit`, { headers: { 'if-match': `"${version}"` } });
const review = (who: IdentityName, id: string, body: unknown) =>
  call(who, 'POST', `${base()}/actors/${id}/review`, { body });
const select = (who: IdentityName, id: string) =>
  call(who, 'POST', `${base()}/actors/${id}/select`);
const sheetOf = (r: { json(): unknown }) => {
  const d = CharacterResponse.parse(r.json()).data;
  if (d.view !== 'full') throw new Error('expected a full sheet');
  return d.sheet;
};
const roster = async () => {
  const d = CharacterReadinessResponse.parse(
    (await call('alice', 'GET', `${base()}/character-readiness`)).json(),
  ).data;
  if (d.view !== 'manager') throw new Error('expected the manager view');
  return d.players;
};
const bobRow = async () => {
  const r = (await roster()).find((x) => x.profileId === pid('bob'));
  if (!r) throw new Error('bob missing from readiness');
  return r;
};
const row = async (id: string) =>
  (
    await pool.query<{
      creation_status: string;
      version: string;
      submitted_revision: string | null;
      level: number | null;
      armor_class: number | null;
      name: string;
    }>(
      `SELECT creation_status, version::text, submitted_revision::text, level, armor_class, name
         FROM actors WHERE id = $1`,
      [id],
    )
  ).rows[0];
const pcsOf = async (who: IdentityName) =>
  Number(
    (
      await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM actors WHERE campaign_id = $1 AND owner_profile_id = $2 AND kind = 'pc'`,
        [A(), pid(who)],
      )
    ).rows[0]?.n,
  );
const setCharacters = (settings: Record<string, boolean | string>) =>
  pool.query(
    `UPDATE campaigns SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{characters}',
       COALESCE(settings->'characters', '{}'::jsonb) || $2::jsonb) WHERE id = $1`,
    [A(), JSON.stringify(settings)],
  );
const codes = (rs: { statusCode: number }[]) => rs.map((r) => r.statusCode).sort();

const FULL = {
  name: 'Wren',
  classLabel: 'Ranger',
  speciesLabel: 'Elf',
  backgroundLabel: 'Outlander',
  level: 3,
  abilityScores: { str: 10, dex: 16, con: 12, int: 11, wis: 14, cha: 8 },
  hpMax: 24,
  hpCurrent: 20,
  armorClass: 15,
  speed: { walk: 35 },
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

describe('conflicting tabs and devices (T2.21)', () => {
  it('five tabs save the same version at once: exactly one lands, the rest get 412, nothing is lost after reload', async () => {
    const s = sheetOf(await create('bob', FULL));
    const edits = [
      { level: 4 },
      { armorClass: 16 },
      { name: 'Wren the Bold' },
      { appearance: 'Grey hood' },
      { backstory: 'Tab five' },
    ];
    const rs = await Promise.all(edits.map((e) => patch('bob', s.id, 0, e)));
    expect(codes(rs)).toEqual([200, 412, 412, 412, 412]);
    expect((await row(s.id))?.version).toBe('1');

    // Every losing tab reloads and re-applies its change on the current version.
    let version = 1;
    for (const [i, r] of rs.entries()) {
      if (r.statusCode === 200) continue;
      const again = await patch('bob', s.id, version, edits[i]);
      expect(again.statusCode).toBe(200);
      version = sheetOf(again).version;
    }
    const final = sheetOf(await call('bob', 'GET', `${base()}/actors/${s.id}`));
    expect(final).toMatchObject({
      version: 5,
      level: 4,
      armorClass: 16,
      name: 'Wren the Bold',
      appearance: 'Grey hood',
      backstory: 'Tab five',
    });
  });

  it('the owner on a phone and the DM on a laptop: one wins, the other is told to reload', async () => {
    const s = sheetOf(await create('bob', FULL));
    const rs = await Promise.all([
      patch('bob', s.id, 0, { hpCurrent: 10 }),
      patch('alice', s.id, 0, { hpCurrent: 22 }),
    ]);
    expect(codes(rs)).toEqual([200, 412]);
    const winner = rs.find((r) => r.statusCode === 200);
    expect((await row(s.id))?.version).toBe('1');
    expect(sheetOf(await call('bob', 'GET', `${base()}/actors/${s.id}`)).hpCurrent).toBe(
      winner ? sheetOf(winner).hpCurrent : -1,
    );
  });

  it('an edit racing a submit on the same version: exactly one applies, and a submit always covers what is stored', async () => {
    for (let round = 0; round < 5; round++) {
      const s = sheetOf(await create('bob', { ...FULL, name: `Racer ${round}` }));
      const [e, sub] = await Promise.all([
        patch('bob', s.id, 0, { level: 9 }),
        submit('bob', s.id, 0),
      ]);
      expect(codes([e, sub])).toEqual([200, 412]);
      const r = await row(s.id);
      if (sub.statusCode === 200) {
        // Submitted first: the stored row is exactly the submitted revision.
        expect(r).toMatchObject({ creation_status: 'ready', level: 3 });
        expect(r?.submitted_revision).toBe(r?.version);
      } else {
        expect(r).toMatchObject({ creation_status: 'draft', level: 9, submitted_revision: null });
      }
    }
  });
});

describe('multiple owned characters (T2.21)', () => {
  it('one-character rule: simultaneous creates with different keys make exactly one character', async () => {
    await setCharacters({ allowMultiplePlayerCharacters: false });
    const rs = await Promise.all(
      Array.from({ length: 6 }, (_, i) => create('bob', { name: `Twin ${i}` })),
    );
    expect(codes(rs)).toEqual([201, 409, 409, 409, 409, 409]);
    expect(await pcsOf('bob')).toBe(1);
  });

  it('multiple allowed: parallel creates each make one; replays of one key make one; edits stay per-character', async () => {
    const idem = randomUUID();
    const rs = await Promise.all([
      create('bob', { name: 'One' }),
      create('bob', { name: 'Two' }),
      create('bob', { name: 'Three' }),
      create('bob', { name: 'Same' }, idem),
      create('bob', { name: 'Same' }, idem),
    ]);
    // A replay racing its original may see it still in flight (409) — never a second row.
    for (const r of rs) expect([201, 200, 409]).toContain(r.statusCode);
    expect(await pcsOf('bob')).toBe(4);

    const ids = rs.slice(0, 3).map((r) => sheetOf(r).id);
    await Promise.all(ids.map((id, i) => patch('bob', id, 0, { level: i + 1 })));
    for (const [i, id] of ids.entries()) {
      expect(await row(id)).toMatchObject({ version: '1', level: i + 1 });
    }
  });

  it('retiring the chosen character: unplayable, cannot be chosen again, frees the one-character slot', async () => {
    await setCharacters({ allowMultiplePlayerCharacters: false });
    const s = sheetOf(await create('bob', FULL));
    expect((await submit('bob', s.id, 0)).statusCode).toBe(200);
    expect((await select('bob', s.id)).statusCode).toBe(200);
    expect(await bobRow()).toMatchObject({ eligible: true });

    await pool.query(`UPDATE actors SET creation_status = 'retired' WHERE id = $1`, [s.id]);
    expect(await bobRow()).toMatchObject({ eligible: false, blocker: 'unplayable' });
    expect((await select('bob', s.id)).statusCode).toBe(409);
    expect((await patch('bob', s.id, 1, { level: 5 })).statusCode).toBe(409);
    // Other players no longer see it at all.
    expect((await call('drew', 'GET', `${base()}/actors/${s.id}`)).statusCode).toBe(404);

    const next = await create('bob', { ...FULL, name: 'Second life' });
    expect(next.statusCode).toBe(201);
    expect((await select('bob', sheetOf(next).id)).statusCode).toBe(200);
    expect(await bobRow()).toMatchObject({ eligible: false, blocker: 'needs_ready' });
  });
});

describe('readiness settings change underneath a character (T2.21)', () => {
  it('approval turned on after a character is ready: it stops being playable until reviewed', async () => {
    const s = sheetOf(await create('bob', FULL));
    expect(sheetOf(await submit('bob', s.id, 0)).status).toBe('ready');
    await select('bob', s.id);
    expect(await bobRow()).toMatchObject({ eligible: true });

    await setCharacters({ approvalRequired: true });
    expect(await bobRow()).toMatchObject({ eligible: false, blocker: 'needs_approval' });
    // It cannot approve itself by being re-submitted.
    expect((await submit('bob', s.id, 1)).statusCode).toBe(409);
    expect((await row(s.id))?.creation_status).toBe('ready');
  });

  it('a profile tightened between load and submit is applied at submit time, and nothing changes on refusal', async () => {
    await setCharacters({ completenessProfile: 'freeform-minimal-v1' });
    const s = sheetOf(await create('bob', { name: 'Just a name' }));
    await setCharacters({ completenessProfile: 'tabletop-basic-v1' });
    const r = await submit('bob', s.id, 0);
    expect(r.statusCode).toBe(422);
    expect(await row(s.id)).toMatchObject({ creation_status: 'draft', version: '0' });
  });
});

describe('no unreviewed approval (T2.21)', () => {
  beforeEach(async () => {
    await setCharacters({ approvalRequired: true });
    await w.grant('A', 'carmen', ['actor.manage_all']);
  });

  it('a manager edit while a review is open moves the revision: approving the old one is refused', async () => {
    const s = sheetOf(await create('bob', FULL));
    const sent = sheetOf(await submit('bob', s.id, 0));
    expect(sent).toMatchObject({ status: 'pending_review', submittedRevision: 1 });

    // A co-DM tidies the sheet while it waits for the DM.
    const edited = sheetOf(await patch('carmen', s.id, 1, { armorClass: 19 }));
    expect(edited).toMatchObject({ status: 'pending_review', version: 2 });

    // The DM had loaded revision 1, which no longer matches what is stored.
    const stale = await review('alice', s.id, { decision: 'approve', revision: 1 });
    expect(stale.statusCode).toBe(409);
    expect((await row(s.id))?.creation_status).toBe('pending_review');

    // After reloading, the DM reviews exactly what is stored now.
    expect(edited.submittedRevision).toBe(2);
    const ok = await review('alice', s.id, { decision: 'approve', revision: 2 });
    expect(ok.statusCode).toBe(200);
    const reviewed = (
      await pool.query<{ actor_revision: string }>(
        `SELECT actor_revision::text FROM character_reviews WHERE actor_id = $1`,
        [s.id],
      )
    ).rows.map((x) => x.actor_revision);
    expect(reviewed).toEqual(['2']);
    expect(await row(s.id)).toMatchObject({ creation_status: 'approved', armor_class: 19 });
  });

  it('an approval racing a manager edit: the approved revision is always the stored content', async () => {
    for (let round = 0; round < 5; round++) {
      const s = sheetOf(await create('bob', { ...FULL, name: `Pending ${round}` }));
      expect((await submit('bob', s.id, 0)).statusCode).toBe(200);
      const [ap, ed] = await Promise.all([
        review('alice', s.id, { decision: 'approve', revision: 1 }),
        patch('carmen', s.id, 1, { armorClass: 20 }),
      ]);
      const r = await row(s.id);
      const rev = (
        await pool.query<{ actor_revision: string }>(
          `SELECT actor_revision::text FROM character_reviews WHERE actor_id = $1`,
          [s.id],
        )
      ).rows;
      if (ap.statusCode === 200) {
        // Approved first; the edit then hit a moved version.
        expect(ed.statusCode).toBe(412);
        expect(r).toMatchObject({ creation_status: 'approved', armor_class: 15 });
        expect(rev.map((x) => x.actor_revision)).toEqual(['1']);
      } else {
        expect(ap.statusCode).toBe(409);
        expect(ed.statusCode).toBe(200);
        expect(r).toMatchObject({ creation_status: 'pending_review', armor_class: 20 });
        expect(r?.submitted_revision).toBe(r?.version);
        expect(rev).toEqual([]);
      }
    }
  });
});

describe('membership removed mid-burst (T2.21)', () => {
  it('every save either landed before removal or is refused after; nothing after removal sticks', async () => {
    const s = sheetOf(await create('bob', FULL));
    expect((await select('bob', s.id)).statusCode).toBe(200);

    // A chain of saves from bob's tab while the DM removes him.
    let version = 0;
    let accepted = 0;
    const saves = (async () => {
      for (let i = 0; i < 20; i++) {
        const r = await patch('bob', s.id, version, { backstory: `save ${i}` });
        if (r.statusCode === 200) {
          accepted++;
          version = sheetOf(r).version;
        } else {
          expect(r.statusCode).toBe(404); // removed: invisible, never 403 with details
          return;
        }
      }
    })();
    const removal = call('alice', 'DELETE', `${base()}/members/${pid('bob')}`);
    const [, rm] = await Promise.all([saves, removal]);
    expect(rm.statusCode).toBe(204);

    const r = await row(s.id);
    expect(Number(r?.version)).toBe(accepted);
    // After removal: no edit, no select, no submit, no list.
    expect((await patch('bob', s.id, accepted, { level: 9 })).statusCode).toBe(404);
    expect((await select('bob', s.id)).statusCode).toBe(404);
    expect((await submit('bob', s.id, accepted)).statusCode).toBe(404);
    expect((await call('bob', 'GET', `${base()}/actors?kind=pc`)).statusCode).toBe(404);
    expect(Number((await row(s.id))?.version)).toBe(accepted);
    // He is no longer in the readiness roster.
    expect((await roster()).some((x) => x.profileId === pid('bob'))).toBe(false);
  });
});
