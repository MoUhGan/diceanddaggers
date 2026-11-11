import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import pg from 'pg';

/**
 * E2E data seeding — ONLY the disposable test database (same guard as global-setup).
 * Used for states the UI cannot create yet (e.g. memberships before invitations exist).
 */
function testDatabaseUrl(): string {
  const env = parseEnv(readFileSync('apps/game-api/.env.test.local', 'utf8'));
  const url = env.DATABASE_URL ?? '';
  if (!new URL(url).pathname.endsWith('_test')) throw new Error('E2E guard: not a test DB');
  return url;
}

export async function withTestDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function profileIdForEmail(c: pg.Client, email: string): Promise<string> {
  const r = await c.query<{ id: string }>(
    `SELECT p.id FROM profiles p JOIN "user" u ON u.id = p.auth_user_id WHERE u.email = $1`,
    [email],
  );
  const id = r.rows[0]?.id;
  if (!id) throw new Error('no profile for that email');
  return id;
}

/** Create a campaign owned by `ownerProfileId` (with its owner DM membership). */
export async function seedCampaign(
  c: pg.Client,
  o: {
    ownerProfileId: string;
    name: string;
    status?: string;
    description?: string;
    ageMinutes?: number;
  },
): Promise<string> {
  const r = await c.query<{ id: string }>(
    `INSERT INTO campaigns (owner_profile_id, name, description, status, updated_at)
     VALUES ($1, $2, $3, $4, now() - make_interval(mins => $5)) RETURNING id`,
    [o.ownerProfileId, o.name, o.description ?? '', o.status ?? 'active', o.ageMinutes ?? 0],
  );
  const id = r.rows[0]?.id ?? '';
  await c.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'dm')`,
    [id, o.ownerProfileId],
  );
  return id;
}

export async function seedMember(
  c: pg.Client,
  campaignId: string,
  profileId: string,
  role: 'co_dm' | 'player' | 'spectator',
): Promise<void> {
  await c.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, $3)`,
    [campaignId, profileId, role],
  );
}
