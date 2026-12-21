/**
 * T0.25 / T0.26 — migration path against the real local PostgreSQL test database.
 * Every test starts from an EMPTY vtt_test (all non-system schemas dropped), which is
 * only safe because the test role cannot reach any other database.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER, runMigrations } from './migrate';
import { migrationStatus } from './status';

const databaseUrl = process.env.DATABASE_URL ?? '';
type Journal = { entries: { tag: string }[] };
const journal = JSON.parse(
  readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8'),
) as Journal;
const ALL_TAGS = journal.entries.map((e) => e.tag);
const tmpDirs: string[] = [];

async function withClient<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

const RESET_SQL = `DO $$ DECLARE s record; BEGIN
  FOR s IN SELECT nspname FROM pg_namespace
    WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
  LOOP EXECUTE format('DROP SCHEMA %I CASCADE', s.nspname); END LOOP;
  CREATE SCHEMA public; END $$;`;

async function resetTestDatabase(): Promise<void> {
  await withClient(async (c) => {
    const db = await c.query<{ db: string }>('SELECT current_database() AS db');
    if (!/_test$/.test(db.rows[0]?.db ?? '')) throw new Error('refusing to reset a non-test DB');
    await c.query(RESET_SQL);
  });
}

/** A copy of the migrations folder that only knows the first `count` migrations. */
function migrationsPrefix(count: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'vtt-migrations-'));
  tmpDirs.push(dir);
  cpSync(MIGRATIONS_FOLDER, dir, { recursive: true });
  const j = JSON.parse(readFileSync(join(dir, 'meta', '_journal.json'), 'utf8')) as Journal;
  j.entries = j.entries.slice(0, count);
  writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(j));
  return dir;
}

async function sqlState(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return (e as { code?: string }).code ?? 'ERR';
  }
}

beforeEach(resetTestDatabase);
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});

describe('migrations on a fresh database (T0.26)', () => {
  it('applies every committed migration in order, then is a no-op', async () => {
    expect(ALL_TAGS).toEqual([
      '0000_better_auth',
      '0001_profiles_rulesets',
      '0002_seed_manual_core_ruleset',
      '0003_phase1_campaigns',
      '0004_phase2_assets_scenes',
      '0005_phase2_actors_tokens_live',
      '0006_mvp1_dice_rolls',
      '0007_mvp2_chat',
      '0008_mvp3_combat',
      '0009_mvp4_fog',
      '0010_character_sheet_pdf',
      '0011_invite_code_ciphertext',
      '0012_campaign_stories',
      '0013_milestone_level',
      '0014_campaign_homebrew',
      '0015_condition_rounds',
      '0016_combat_temp_hp',
      '0017_death_saves',
      '0018_movement',
      '0019_action_economy',
      '0020_turn_log',
      '0021_roll_requests',
      '0022_last_undo',
      '0023_combat_log',
      '0024_balance',
      '0025_memorial',
      '0026_fight_end',
      '0027_backpack',
      '0028_character_wishes',
      '0029_character_library',
      '0030_pending_damage',
      '0031_combat_log_down',
      '0032_loot_notices',
      '0033_story_cards',
    ]);
    const first = await runMigrations({ databaseUrl });
    expect(first).toEqual({ database: 'vtt_test', applied: ALL_TAGS, total: ALL_TAGS.length });

    const tables = await withClient((c) =>
      c.query<{ t: string }>(
        `SELECT table_name AS t FROM information_schema.tables
         WHERE table_schema = 'public' ORDER BY 1`,
      ),
    );
    expect(tables.rows.map((r) => r.t)).toEqual([
      'account',
      'actor_items',
      'actor_purses',
      'actors',
      'asset_upload_intents',
      'assets',
      'audit_log',
      'campaign_homebrew',
      'campaign_invites',
      'campaign_members',
      'campaign_state',
      'campaign_stories',
      'campaigns',
      'character_deaths',
      'character_reviews',
      'character_waivers',
      'character_wishes',
      'chat_messages',
      'combat_encounters',
      'combat_log',
      'combatants',
      'command_receipts',
      'dice_rolls',
      'game_events',
      'game_sessions',
      'game_snapshots',
      'http_idempotency_keys',
      'loot_notices',
      'profiles',
      'rulesets',
      'scene_layers',
      'scene_objects',
      'scenes',
      'session',
      'story_card_seen',
      'story_cards',
      'tokens',
      'user',
      'verification',
    ]);

    const seed = await withClient((c) =>
      c.query(`SELECT slug, version, edition_tag FROM rulesets ORDER BY slug`),
    );
    expect(seed.rows).toEqual([{ slug: 'manual-core', version: '1', edition_tag: 'none' }]);

    const second = await runMigrations({ databaseUrl });
    expect(second.applied).toEqual([]);
    expect(second.total).toBe(ALL_TAGS.length);

    const pool = new pg.Pool({ connectionString: databaseUrl });
    try {
      expect(await migrationStatus(pool)).toEqual({
        expected: ALL_TAGS.length,
        applied: ALL_TAGS.length,
        latestApplied: ALL_TAGS.at(-1),
        upToDate: true,
      });
    } finally {
      await pool.end();
    }
  });
});

describe('upgrade of a previously initialized, populated database (T0.26)', () => {
  it('keeps existing auth rows and enforces the new constraints', async () => {
    const r0 = await runMigrations({ databaseUrl, migrationsFolder: migrationsPrefix(1) });
    expect(r0.applied).toEqual(['0000_better_auth']);

    // T0.40: a database behind the code is reported as not up to date.
    const pool = new pg.Pool({ connectionString: databaseUrl });
    try {
      expect(await migrationStatus(pool)).toEqual({
        expected: ALL_TAGS.length,
        applied: 1,
        latestApplied: '0000_better_auth',
        upToDate: false,
      });
    } finally {
      await pool.end();
    }

    // Populate the "older" schema the way Better Auth would.
    await withClient(async (c) => {
      await c.query(
        `INSERT INTO "user" (id, name, email, email_verified) VALUES
          ('u_alice', 'Alice', 'alice@example.test', true),
          ('u_bob', 'Bob', 'bob@example.test', false)`,
      );
      await c.query(
        `INSERT INTO session (id, expires_at, token, updated_at, user_id)
         VALUES ('s1', now() + interval '1 day', 'tok-1', now(), 'u_alice')`,
      );
      await c.query(
        `INSERT INTO account (id, account_id, provider_id, user_id, password, updated_at)
         VALUES ('a1', 'u_alice', 'credential', 'u_alice', 'hash-not-real', now())`,
      );
    });

    const r1 = await runMigrations({ databaseUrl });
    expect(r1.applied).toEqual(ALL_TAGS.slice(1));
    expect(r1.total).toBe(ALL_TAGS.length);

    await withClient(async (c) => {
      const users = await c.query(`SELECT id, email FROM "user" ORDER BY id`);
      expect(users.rows).toEqual([
        { id: 'u_alice', email: 'alice@example.test' },
        { id: 'u_bob', email: 'bob@example.test' },
      ]);
      expect((await c.query(`SELECT count(*)::int AS n FROM session`)).rows[0]).toEqual({ n: 1 });
      expect((await c.query(`SELECT count(*)::int AS n FROM account`)).rows[0]).toEqual({ n: 1 });

      // New tables work with the old data...
      await c.query(
        `INSERT INTO profiles (auth_user_id, display_name) VALUES ('u_alice', 'Alice')`,
      );
      // ...and their constraints hold.
      const insert = (user: string, name: string) =>
        c.query(`INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, $2)`, [user, name]);
      expect(await sqlState(insert('u_nobody', 'X'))).toBe('23503'); // foreign key
      expect(await sqlState(insert('u_bob', ''))).toBe('23514'); // display-name length check
      expect(await sqlState(insert('u_alice', 'Again'))).toBe('23505'); // one profile per account
      expect(await sqlState(c.query(`DELETE FROM "user" WHERE id = 'u_alice'`))).toBe('23503'); // RESTRICT
    });
  });
});

describe('upgrade of a populated Phase 1 database to Phase 2 (T2.24)', () => {
  it('keeps campaigns, members, invites and state; new links work on the old rows', async () => {
    const r0 = await runMigrations({ databaseUrl, migrationsFolder: migrationsPrefix(4) });
    expect(r0.applied.at(-1)).toBe('0003_phase1_campaigns');

    const ids = await withClient(async (c) => {
      await c.query(
        `INSERT INTO "user" (id, name, email) VALUES ('u_dm', 'DM', 'dm@example.test')`,
      );
      const p = await c.query<{ id: string }>(
        `INSERT INTO profiles (auth_user_id, display_name) VALUES ('u_dm', 'DM') RETURNING id`,
      );
      const profile = p.rows[0]?.id ?? '';
      const camp = await c.query<{ id: string }>(
        `INSERT INTO campaigns (owner_profile_id, name, status) VALUES ($1, 'Old Campaign', 'active') RETURNING id`,
        [profile],
      );
      const campaign = camp.rows[0]?.id ?? '';
      await c.query(
        `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'dm')`,
        [campaign, profile],
      );
      await c.query(`INSERT INTO campaign_state (campaign_id, state_version) VALUES ($1, 7)`, [
        campaign,
      ]);
      return { profile, campaign };
    });

    const r1 = await runMigrations({ databaseUrl });
    expect(r1.applied).toEqual([
      '0004_phase2_assets_scenes',
      '0005_phase2_actors_tokens_live',
      '0006_mvp1_dice_rolls',
      '0007_mvp2_chat',
      '0008_mvp3_combat',
      '0009_mvp4_fog',
      '0010_character_sheet_pdf',
      '0011_invite_code_ciphertext',
      '0012_campaign_stories',
      '0013_milestone_level',
      '0014_campaign_homebrew',
      '0015_condition_rounds',
      '0016_combat_temp_hp',
      '0017_death_saves',
      '0018_movement',
      '0019_action_economy',
      '0020_turn_log',
      '0021_roll_requests',
      '0022_last_undo',
      '0023_combat_log',
      '0024_balance',
      '0025_memorial',
      '0026_fight_end',
      '0027_backpack',
      '0028_character_wishes',
      '0029_character_library',
      '0030_pending_damage',
      '0031_combat_log_down',
      '0032_loot_notices',
      '0033_story_cards',
    ]);

    await withClient(async (c) => {
      const old = await c.query(
        `SELECT c.name, c.status, s.state_version::int AS v, s.active_scene_id, m.role
           FROM campaigns c JOIN campaign_state s ON s.campaign_id = c.id
           JOIN campaign_members m ON m.campaign_id = c.id WHERE c.id = $1`,
        [ids.campaign],
      );
      expect(old.rows).toEqual([
        { name: 'Old Campaign', status: 'active', v: 7, active_scene_id: null, role: 'dm' },
      ]);
      // A scene can now be created for the old campaign and made active.
      const scene = await c.query<{ id: string }>(
        `INSERT INTO scenes (campaign_id, name, width_px, height_px) VALUES ($1, 'First Map', 1000, 800) RETURNING id`,
        [ids.campaign],
      );
      expect(
        await sqlState(
          c.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
            ids.campaign,
            scene.rows[0]?.id,
          ]),
        ),
      ).toBe('OK');
    });
  });
});

describe('upgrade of a populated Phase 2a database to Phase 2b (T2.29)', () => {
  it('keeps members, scenes and layers; actors, tokens and selection work on the old rows', async () => {
    const r0 = await runMigrations({ databaseUrl, migrationsFolder: migrationsPrefix(5) });
    expect(r0.applied.at(-1)).toBe('0004_phase2_assets_scenes');

    const ids = await withClient(async (c) => {
      await c.query(
        `INSERT INTO "user" (id, name, email) VALUES ('u_dm2', 'DM', 'dm2@example.test')`,
      );
      const p = await c.query<{ id: string }>(
        `INSERT INTO profiles (auth_user_id, display_name) VALUES ('u_dm2', 'DM') RETURNING id`,
      );
      const profile = p.rows[0]?.id ?? '';
      const camp = await c.query<{ id: string }>(
        `INSERT INTO campaigns (owner_profile_id, name) VALUES ($1, 'Phase 2a Campaign') RETURNING id`,
        [profile],
      );
      const campaign = camp.rows[0]?.id ?? '';
      await c.query(
        `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'dm')`,
        [campaign, profile],
      );
      await c.query(`INSERT INTO campaign_state (campaign_id, state_version) VALUES ($1, 3)`, [
        campaign,
      ]);
      const s = await c.query<{ id: string }>(
        `INSERT INTO scenes (campaign_id, name, width_px, height_px) VALUES ($1, 'Old Map', 500, 500) RETURNING id`,
        [campaign],
      );
      const scene = s.rows[0]?.id ?? '';
      const l = await c.query<{ id: string }>(
        `INSERT INTO scene_layers (campaign_id, scene_id, layer_key) VALUES ($1, $2, 'tokens') RETURNING id`,
        [campaign, scene],
      );
      return { profile, campaign, scene, layer: l.rows[0]?.id ?? '' };
    });

    const r1 = await runMigrations({ databaseUrl });
    expect(r1.applied).toEqual([
      '0005_phase2_actors_tokens_live',
      '0006_mvp1_dice_rolls',
      '0007_mvp2_chat',
      '0008_mvp3_combat',
      '0009_mvp4_fog',
      '0010_character_sheet_pdf',
      '0011_invite_code_ciphertext',
      '0012_campaign_stories',
      '0013_milestone_level',
      '0014_campaign_homebrew',
      '0015_condition_rounds',
      '0016_combat_temp_hp',
      '0017_death_saves',
      '0018_movement',
      '0019_action_economy',
      '0020_turn_log',
      '0021_roll_requests',
      '0022_last_undo',
      '0023_combat_log',
      '0024_balance',
      '0025_memorial',
      '0026_fight_end',
      '0027_backpack',
      '0028_character_wishes',
      '0029_character_library',
      '0030_pending_damage',
      '0031_combat_log_down',
      '0032_loot_notices',
      '0033_story_cards',
    ]);

    await withClient(async (c) => {
      const old = await c.query(
        `SELECT m.role, m.selected_actor_id, s.state_version::int AS v, sc.name AS scene
           FROM campaign_members m JOIN campaign_state s ON s.campaign_id = m.campaign_id
           JOIN scenes sc ON sc.campaign_id = m.campaign_id WHERE m.campaign_id = $1`,
        [ids.campaign],
      );
      expect(old.rows).toEqual([{ role: 'dm', selected_actor_id: null, v: 3, scene: 'Old Map' }]);
      const a = await c.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Hero', 'draft') RETURNING id`,
        [ids.campaign, ids.profile],
      );
      const actor = a.rows[0]?.id ?? '';
      expect(
        await sqlState(
          c.query(
            `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id) VALUES ($1, $2, $3, $4)`,
            [ids.campaign, ids.scene, ids.layer, actor],
          ),
        ),
      ).toBe('OK');
      expect(
        await sqlState(
          c.query(`UPDATE campaign_members SET selected_actor_id = $2 WHERE campaign_id = $1`, [
            ids.campaign,
            actor,
          ]),
        ),
      ).toBe('OK');
    });
  });
});

describe('serialized migration runner (T0.25)', () => {
  it('two concurrent runs apply each migration exactly once', async () => {
    const [a, b] = await Promise.all([
      runMigrations({ databaseUrl }),
      runMigrations({ databaseUrl }),
    ]);
    expect([...a.applied, ...b.applied].sort()).toEqual([...ALL_TAGS].sort());
    expect(a.total).toBe(ALL_TAGS.length);
    expect(b.total).toBe(ALL_TAGS.length);
    const rows = await withClient((c) =>
      c.query<{ n: number }>(`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`),
    );
    expect(rows.rows[0]?.n).toBe(ALL_TAGS.length);
  });

  it('refuses a non-local database outside production, before connecting', async () => {
    await expect(
      runMigrations({
        databaseUrl: 'postgres://u:p@db.railway.internal:5432/railway',
        nodeEnv: 'development',
      }),
    ).rejects.toThrow(/non-local database/);
  });
});
