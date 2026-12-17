import { noGrants, type CampaignRole } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import type { CampaignStore } from '../campaigns/campaign-routes.js';
import type { InviteStore } from '../campaigns/invite-store.js';
import type { MemberStore } from '../campaigns/member-store.js';
import type { RedeemStore } from '../campaigns/redeem-store.js';
import type { AssetService } from '../assets/asset-service.js';
import type { SceneStore } from '../scenes/scene-store.js';
import type { CharacterStore } from '../actors/character-store.js';
import type { WaiverStore } from '../actors/waiver-store.js';
import type { SnapshotStore } from '../live/snapshot-store.js';
import { loadEnv } from '../env.js';
import type { ProfileStore } from '../profile/me-routes.js';
import { BASE_TEST_ENV } from '../test-env.js';
import { accessFromRow } from './campaign-access.js';
import { CAPABILITIES, can, type Capability, type Standing } from './capabilities.js';
import type { RouteAccess } from './route-access.js';

const env = loadEnv(BASE_TEST_ENV);
const grants = (...on: string[]) => ({
  schemaVersion: 1,
  grants: { ...noGrants(), ...Object.fromEntries(on.map((g) => [g, true])) },
});
const who = (role: CampaignRole, isOwner = false, permissions: unknown = {}): Standing => ({
  role,
  isOwner,
  permissions,
});

describe('capability matrix (AUTH §5.2) — T1.16', () => {
  const owner = who('dm', true);
  const coDm = who('co_dm');
  const coDmMembers = who('co_dm', false, grants('members.manage_limited'));
  const coDmInvites = who('co_dm', false, grants('invites.manage_limited'));
  const coDmScenes = who('co_dm', false, grants('scene.manage'));
  const coDmActors = who('co_dm', false, grants('actor.manage_all'));
  const coDmReview = who('co_dm', false, grants('characters.review'));
  const player = who('player');
  const spectator = who('spectator');
  // A player whose stored JSON claims co-DM grants: grants only count for their role.
  const forgedPlayer = who(
    'player',
    false,
    grants('members.manage_limited', 'invites.manage_limited'),
  );

  const expected: Record<Capability, Standing[]> = {
    'campaign.read': [
      owner,
      coDm,
      coDmMembers,
      coDmInvites,
      coDmScenes,
      coDmActors,
      coDmReview,
      player,
      spectator,
      forgedPlayer,
    ],
    'members.read': [
      owner,
      coDm,
      coDmMembers,
      coDmInvites,
      coDmScenes,
      coDmActors,
      coDmReview,
      player,
      spectator,
      forgedPlayer,
    ],
    'campaign.update': [owner],
    'campaign.delete': [owner],
    'campaign.restore': [owner],
    'invites.manage_any_role': [owner],
    'members.manage_any_role': [owner],
    'combat.manage': [owner],
    'story.read': [owner],
    'story.write': [owner],
    'members.manage': [owner, coDmMembers],
    'invites.manage': [owner, coDmInvites],
    'assets.manage': [owner, coDmScenes],
    'scenes.manage': [owner, coDmScenes],
    'characters.manage_all': [owner, coDmActors],
    'characters.review': [owner, coDmReview],
    'characters.waive': [owner],
  };
  const everyone = [
    owner,
    coDm,
    coDmMembers,
    coDmInvites,
    coDmScenes,
    coDmActors,
    coDmReview,
    player,
    spectator,
    forgedPlayer,
  ];

  it('every capability is covered by this table', () => {
    expect(Object.keys(expected).sort()).toEqual([...CAPABILITIES].sort());
  });

  for (const cap of CAPABILITIES) {
    it(`${cap}: allowed exactly for the expected standings`, () => {
      for (const s of everyone) {
        expect(can(s, cap), `${cap} ${JSON.stringify(s)}`).toBe(expected[cap].includes(s));
      }
    });
  }

  it('the owner is "dm" with no stored grants; inactive non-owners have no standing', () => {
    const base = { status: 'active' as const, permissions: grants('scene.manage') };
    expect(
      accessFromRow('c', 'me', { ...base, ownerProfileId: 'me', role: null, isActive: null }),
    ).toMatchObject({
      role: 'dm',
      isOwner: true,
      permissions: {},
    });
    expect(
      accessFromRow('c', 'me', { ...base, ownerProfileId: 'x', role: 'player', isActive: false }),
    ).toBeNull();
    expect(
      accessFromRow('c', 'me', { ...base, ownerProfileId: 'x', role: null, isActive: null }),
    ).toBeNull();
  });
});

describe('every /api route declares its access policy — T1.16', () => {
  const stub = {} as never;
  it('the server refuses to start with an undeclared /api route', async () => {
    const app = await buildApp({ env, logger: false });
    expect(() => app.get('/api/sneaky', async () => ({}))).toThrow(/declares no access policy/);
    await app.close();
  });

  it('a campaign-scoped declaration needs :campaignId and an access database', async () => {
    const app = await buildApp({ env, logger: false });
    expect(() =>
      app.get(
        '/api/x/:campaignId',
        { config: { access: { campaign: 'campaign.read' } } },
        async () => ({}),
      ),
    ).toThrow(/no accessDb/);
    await app.close();
    const withDb = await buildApp({ env, logger: false, accessDb: { query: stub } });
    expect(() =>
      withDb.get('/api/x', { config: { access: { campaign: 'campaign.read' } } }, async () => ({})),
    ).toThrow(/no :campaignId/);
    await withDb.close();
  });

  it('reviewed policy table: exactly these routes, with exactly these declarations', async () => {
    // Build the app exactly as the server does (all stores), recording each /api route.
    const seen: string[] = [];
    const app = await buildApp({
      env,
      logger: false,
      accessDb: { query: stub },
      onRouteForTests: (r) => {
        if (!r.url.startsWith('/api/') || r.method === 'HEAD') return;
        const a = (r.config as { access?: RouteAccess } | undefined)?.access;
        seen.push(
          `${String(r.method)} ${r.url} → ${typeof a === 'string' ? a : `${a?.campaign}${a?.play ? ' +play' : ''}`}`,
        );
      },
      profileStore: stub as ProfileStore,
      campaignStore: stub as CampaignStore,
      memberStore: stub as MemberStore,
      inviteStore: stub as InviteStore,
      redeemStore: stub as RedeemStore,
      assetService: stub as AssetService,
      sceneStore: stub as SceneStore,
      characterStore: stub as CharacterStore,
      waiverStore: stub as WaiverStore,
      snapshotStore: stub as SnapshotStore,
    });
    await app.ready();
    await app.close();
    expect(seen.sort()).toEqual(
      [
        'GET /api/me → self',
        'GET /api/me/characters → self',
        // The signed-in user's private character library (characters made before joining).
        'POST /api/me/library → self',
        // Characters as files (owner request 2026-11-24): import into my own library; export
        // checks owner or DM in the store.
        'POST /api/me/library/import → self',
        'GET /api/campaigns/:campaignId/actors/:actorId/export → campaign.read',
        'PATCH /api/me → self',
        'GET /api/campaigns → account',
        'POST /api/campaigns → account',
        'GET /api/campaigns/:campaignId → campaign.read',
        'PATCH /api/campaigns/:campaignId → campaign.update',
        'DELETE /api/campaigns/:campaignId → campaign.delete',
        'POST /api/campaigns/:campaignId/restore → account',
        'GET /api/campaigns/:campaignId/members → members.read',
        'PATCH /api/campaigns/:campaignId/members/:profileId → members.manage',
        'DELETE /api/campaigns/:campaignId/members/:profileId → members.read',
        'POST /api/campaigns/:campaignId/members/:profileId/leave-table → campaign.read',
        'GET /api/campaigns/:campaignId/invites → invites.manage',
        'POST /api/campaigns/:campaignId/invites → invites.manage',
        'DELETE /api/campaigns/:campaignId/invites/:inviteId → invites.manage',
        'POST /api/invites/redeem → account',
        'GET /api/campaigns/:campaignId/assets → campaign.read +play',
        'POST /api/campaigns/:campaignId/assets/upload-intent → campaign.read',
        'POST /api/campaigns/:campaignId/assets/confirm → campaign.read',
        'GET /api/campaigns/:campaignId/actors/:actorId/sheet-pdf → campaign.read',
        'DELETE /api/campaigns/:campaignId/actors/:actorId/sheet-pdf → campaign.read',
        'GET /api/campaigns/:campaignId/assets/:assetId/access → campaign.read +play',
        'DELETE /api/campaigns/:campaignId/assets/:assetId → assets.manage',
        'GET /api/campaigns/:campaignId/scenes → campaign.read +play',
        'POST /api/campaigns/:campaignId/scenes → scenes.manage',
        'GET /api/campaigns/:campaignId/scenes/:sceneId → campaign.read +play',
        'PATCH /api/campaigns/:campaignId/scenes/:sceneId → scenes.manage',
        'DELETE /api/campaigns/:campaignId/scenes/:sceneId → scenes.manage',
        'GET /api/campaigns/:campaignId/snapshot → campaign.read +play',
        'GET /api/campaigns/:campaignId/rolls → campaign.read +play',
        'GET /api/campaigns/:campaignId/chat → campaign.read +play',
        'GET /api/campaigns/:campaignId/combat → campaign.read +play',
        'GET /api/campaigns/:campaignId/story → campaign.read',
        'PUT /api/campaigns/:campaignId/story → campaign.read',
        'GET /api/campaigns/:campaignId/memorial → campaign.read',
        'PATCH /api/campaigns/:campaignId/memorial/:deathId → campaign.read',
        'POST /api/campaigns/:campaignId/story/generate → campaign.read',
        'POST /api/campaigns/:campaignId/story/expand → campaign.read',
        'POST /api/campaigns/:campaignId/story/forge → campaign.read',
        'POST /api/campaigns/:campaignId/story/forge/voice → campaign.read',
        // The story at the table (owner request 2026-12-02): DM side or own cards, in the handler.
        'POST /api/campaigns/:campaignId/story/progress → campaign.read',
        'POST /api/campaigns/:campaignId/story/cards → campaign.read',
        'GET /api/campaigns/:campaignId/story/cards → campaign.read',
        'POST /api/campaigns/:campaignId/story/cards/seen → campaign.read',
        'POST /api/campaigns/:campaignId/story/transition → campaign.read',
        // Any member; the picker (no ?kind) re-checks scenes.manage, the store decides the rest.
        'GET /api/campaigns/:campaignId/actors → campaign.read',
        'POST /api/campaigns/:campaignId/actors → campaign.read',
        'GET /api/campaigns/:campaignId/actors/:actorId → campaign.read',
        'PATCH /api/campaigns/:campaignId/actors/:actorId → campaign.read',
        'POST /api/campaigns/:campaignId/actors/:actorId/build → campaign.read',
        'POST /api/campaigns/:campaignId/actors/:actorId/mirror → campaign.read',
        'POST /api/campaigns/:campaignId/actors/:actorId/mirror/voice → campaign.read',
        'POST /api/campaigns/:campaignId/actors/:actorId/level-up → campaign.read',
        // Change spells (owner request 2026-11-23): owner or DM checked in the handler.
        'POST /api/campaigns/:campaignId/actors/:actorId/spells → campaign.read',
        'DELETE /api/campaigns/:campaignId/actors/:actorId → campaign.read',
        'POST /api/campaigns/:campaignId/actors/import → campaign.read',
        'POST /api/campaigns/:campaignId/actors/:actorId/resources → campaign.read',
        'POST /api/campaigns/:campaignId/actors/:actorId/color → campaign.read',
        'POST /api/campaigns/:campaignId/milestone → campaign.read',
        'GET /api/campaigns/:campaignId/homebrew → campaign.read',
        'PUT /api/campaigns/:campaignId/homebrew → campaign.read',
        'POST /api/campaigns/:campaignId/actors/:actorId/submit → campaign.read',
        'POST /api/campaigns/:campaignId/actors/:actorId/select → campaign.read',
        'POST /api/campaigns/:campaignId/actors/:actorId/review → campaign.read',
        'GET /api/campaigns/:campaignId/character-readiness → campaign.read',
        'GET /api/campaigns/:campaignId/waivers → characters.waive',
        'POST /api/campaigns/:campaignId/waivers → characters.waive',
        'DELETE /api/campaigns/:campaignId/waivers/:waiverId → characters.waive',
      ].sort(),
    );
  });
});
