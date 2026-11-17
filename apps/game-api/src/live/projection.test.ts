import { randomUUID } from 'node:crypto';
import { ManagerSnapshot, MemberSnapshot, noGrants, type CampaignRole } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import type { CampaignAccess } from '../security/capabilities.js';
import type { LayerRow, SceneRow } from '../scenes/scene-store.js';
import { createCanaries } from '../test-support/secret-canary.js';
import {
  projectSnapshot,
  type CanonicalView,
  type ObjectRow,
  type TokenRow,
} from './projection.js';

/** T2.31 — the projection rules, on canonical rows that deliberately contain secrets. */

const campaignId = randomUUID();
const ids = {
  owner: randomUUID(),
  bob: randomUUID(),
  other: randomUUID(),
  carmen: randomUUID(),
  drew: randomUUID(),
};
function must<T>(v: T | null | undefined, what = 'value'): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

const CURSOR = 'v1.' + 'x'.repeat(60);

const access = (
  profileId: string,
  role: CampaignRole,
  opts: { isOwner?: boolean; grants?: string[] } = {},
): CampaignAccess => ({
  campaignId,
  profileId,
  status: 'active',
  isOwner: opts.isOwner ?? false,
  role,
  permissions: {
    schemaVersion: 1,
    grants: { ...noGrants(), ...Object.fromEntries((opts.grants ?? []).map((g) => [g, true])) },
  },
});
const viewers = {
  owner: access(ids.owner, 'dm', { isOwner: true }),
  coDmScenes: access(ids.carmen, 'co_dm', { grants: ['scene.manage'] }),
  coDmPlain: access(ids.carmen, 'co_dm'),
  bob: access(ids.bob, 'player'),
  other: access(ids.other, 'player'),
  drew: access(ids.drew, 'spectator'),
};

function world() {
  const canary = createCanaries();
  const sceneId = randomUUID();
  const layer = (key: string, vis: 'party' | 'dm', sort: number): LayerRow => ({
    id: randomUUID(),
    scene_id: sceneId,
    layer_key: key,
    sort_order: sort,
    default_visibility: vis,
    is_locked: false,
  });
  const layers = {
    background: layer('background', 'party', 0),
    objects: layer('objects', 'party', 10),
    tokens: layer('tokens', 'party', 20),
    gm: layer('gm', 'dm', 30),
  };
  canary.id('gm layer id', layers.gm.id);
  const scene: SceneRow = {
    id: sceneId,
    name: 'Cave',
    background_asset_id: null,
    grid_type: 'square',
    hex_orientation: null,
    grid_cell_px: '50',
    grid_offset_x: '0',
    grid_offset_y: '0',
    grid_units_per_cell: '5',
    grid_unit_label: 'ft',
    width_px: 1000,
    height_px: 800,
    sort_order: 0,
    is_archived: false,
    is_active: true,
    fog_enabled: false,
    fog_reveals: [],
    version: '3',
    updated_at: new Date('2026-11-11T00:00:00Z'),
  };
  const token = (over: Partial<TokenRow>): TokenRow => ({
    id: randomUUID(),
    layer_id: layers.tokens.id,
    actor_id: null,
    image_asset_id: null,
    label: 'Token',
    position_x: '2.5',
    position_y: '3.5',
    width_cells: '1',
    height_cells: '1',
    rotation_degrees: '0',
    visibility: 'party',
    is_locked: false,
    version: '7',
    actor_owner_profile_id: null,
    ...over,
  });
  const bobsActor = randomUUID();
  const tokens = {
    bobs: token({ label: 'Sir Clumsy', actor_id: bobsActor, actor_owner_profile_id: ids.bob }),
    bobsLocked: token({
      label: 'Bob (locked)',
      actor_id: bobsActor,
      actor_owner_profile_id: ids.bob,
      is_locked: true,
    }),
    npc: token({ label: 'Innkeeper', version: '41' }),
    hidden: token({ label: canary.text('hidden goblin label'), visibility: 'dm' }),
    conditional: token({ label: canary.text('conditional label'), visibility: 'conditional' }),
    onGm: token({ label: canary.text('gm-layer token label'), layer_id: layers.gm.id }),
  };
  canary.id('hidden token id', tokens.hidden.id);
  canary.id('conditional token id', tokens.conditional.id);
  canary.id('gm-layer token id', tokens.onGm.id);
  const view: CanonicalView = {
    campaignId,
    stateVersion: 987654,
    activeSceneId: sceneId,
    scene,
    layers: Object.values(layers),
    tokens: Object.values(tokens),
    objects: [],
  };
  const obj = (over: Partial<ObjectRow>): ObjectRow => ({
    id: randomUUID(),
    layer_id: layers.objects.id,
    kind: 'pin',
    transform: { x: 1.5, y: 1.5, width: 1, height: 1, rotation: 0 },
    properties: { label: 'Well', color: '#ffffff' },
    visibility: 'party',
    version: '2',
    ...over,
  });
  const objects = {
    well: obj({}),
    trap: obj({
      properties: { label: canary.text('dm-only pin label'), color: '#ff0000' },
      visibility: 'dm',
    }),
    lair: obj({
      kind: 'shape',
      layer_id: layers.gm.id,
      properties: { label: canary.text('gm-layer area label'), color: '#000000' },
    }),
    // A kind the client cannot draw yet: nobody receives it.
    prop: obj({ kind: 'prop', properties: { label: 'unsupported prop' } }),
  };
  canary.id('dm-only pin id', objects.trap.id);
  canary.id('gm-layer area id', objects.lair.id);
  view.objects = Object.values(objects);
  return { canary, view, layers, tokens, scene, bobsActor, objects };
}

describe('projectSnapshot — member view (T2.31)', () => {
  it('players, spectators and co-DMs without scene.manage never receive hidden data', () => {
    const { canary, view } = world();
    for (const [name, viewer] of Object.entries({
      bob: viewers.bob,
      drew: viewers.drew,
      coDmPlain: viewers.coDmPlain,
    })) {
      const s = projectSnapshot(viewer, view, CURSOR);
      expect(s.view, name).toBe('member');
      canary.assertAbsent(s, `${name} snapshot`);
      expect(JSON.stringify(s), name).not.toContain('987654'); // no global version
      expect(MemberSnapshot.parse(s)).toEqual(s);
    }
    // Non-vacuous: the DM view of the same rows has every canary.
    canary.assertPresent(projectSnapshot(viewers.owner, view, CURSOR), 'DM snapshot');
  });

  it('keeps party layers and party tokens; drops gm layer and its tokens', () => {
    const { view, layers, tokens } = world();
    const s = MemberSnapshot.parse(projectSnapshot(viewers.drew, view, CURSOR));
    expect(s.scene?.layers.map((l) => l.key)).toEqual(['background', 'objects', 'tokens']);
    expect(s.tokens.map((t) => t.id).sort()).toEqual(
      [tokens.bobs.id, tokens.bobsLocked.id, tokens.npc.id].sort(),
    );
    expect(s.scene?.layers.some((l) => l.id === layers.gm.id)).toBe(false);
  });

  it('only the owning player controls a token (and only when unlocked); version only then', () => {
    const { view, tokens } = world();
    const byId = (s: MemberSnapshot) => new Map(s.tokens.map((t) => [t.id, t]));
    const bob = byId(MemberSnapshot.parse(projectSnapshot(viewers.bob, view, CURSOR)));
    expect(bob.get(tokens.bobs.id)).toMatchObject({ controlledByViewer: true, version: 7 });
    expect(bob.get(tokens.bobsLocked.id)?.controlledByViewer).toBe(false);
    expect(bob.get(tokens.bobsLocked.id)).not.toHaveProperty('version');
    expect(bob.get(tokens.npc.id)).not.toHaveProperty('version');
    for (const v of [viewers.other, viewers.drew, viewers.coDmPlain]) {
      const s = MemberSnapshot.parse(projectSnapshot(v, view, CURSOR));
      expect(s.tokens.every((t) => !t.controlledByViewer && t.version === undefined)).toBe(true);
    }
  });

  it('member tokens carry geometry only; the actor link only on the viewer’s OWN tokens (T2.17)', () => {
    const { view, bobsActor } = world();
    const s = projectSnapshot(viewers.bob, view, CURSOR);
    for (const t of s.tokens) {
      expect(Object.keys(t).sort()).toEqual(
        expect.arrayContaining(['id', 'layerId', 'label', 'position', 'size', 'rotation']),
      );
      if (t.controlledByViewer) {
        expect(t.actorId).toBe(bobsActor); // Bob's own character
      } else {
        expect(t).not.toHaveProperty('actorId');
      }
      expect(t).not.toHaveProperty('visibility');
      expect(t).not.toHaveProperty('isLocked');
    }
    expect(s.tokens.some((t) => t.controlledByViewer)).toBe(true);
    // Nobody else ever learns which character a token belongs to.
    for (const other of [viewers.drew, viewers.coDmPlain]) {
      expect(JSON.stringify(projectSnapshot(other, view, CURSOR))).not.toContain(bobsActor);
    }
  });

  it('a non-active or archived scene projects to nothing for members', () => {
    const { view, canary } = world();
    const notActive = { ...view, activeSceneId: randomUUID() };
    const archived = { ...view, scene: { ...must(view.scene), is_archived: true } };
    const none = { ...view, activeSceneId: null };
    for (const v of [notActive, archived, none]) {
      const s = MemberSnapshot.parse(projectSnapshot(viewers.bob, v, CURSOR));
      expect(s.scene).toBeNull();
      expect(s.tokens).toEqual([]);
      canary.assertAbsent(s, 'member snapshot of a non-active scene');
      expect(JSON.stringify(s)).not.toContain('Innkeeper');
    }
  });

  it('viewer flags follow the role', () => {
    const { view } = world();
    expect(projectSnapshot(viewers.bob, view, CURSOR).viewer).toEqual({
      role: 'player',
      canManageScenes: false,
      canMoveOwnedTokens: true,
      character: null, // set by the snapshot store from the member's selection (T2.17)
    });
    expect(projectSnapshot(viewers.drew, view, CURSOR).viewer.canMoveOwnedTokens).toBe(false);
    expect(projectSnapshot(viewers.coDmPlain, view, CURSOR).viewer.canMoveOwnedTokens).toBe(false);
  });
});

describe('projectSnapshot — manager view (T2.31)', () => {
  it('owner and co-DM with scene.manage see every token with full fields', () => {
    const { view, tokens } = world();
    for (const v of [viewers.owner, viewers.coDmScenes]) {
      const s = ManagerSnapshot.parse(projectSnapshot(v, view, CURSOR));
      expect(s.stateVersion).toBe('987654');
      expect(s.tokens).toHaveLength(Object.keys(tokens).length);
      expect(s.scene?.layers.map((l) => l.key)).toContain('gm');
      const hidden = s.tokens.find((t) => t.id === tokens.hidden.id);
      expect(hidden).toMatchObject({ visibility: 'dm', version: 7, controlledByViewer: true });
      expect(s.viewer.canManageScenes).toBe(true);
    }
  });

  it('a manager may project a non-active scene; activeSceneId still names the real one', () => {
    const { view } = world();
    const other = randomUUID();
    const s = ManagerSnapshot.parse(
      projectSnapshot(viewers.owner, { ...view, activeSceneId: other }, CURSOR),
    );
    expect(s.activeSceneId).toBe(other);
    expect(s.scene?.id).toBe(view.scene?.id);
  });

  it('strict output schemas reject a stray field (leak guard)', () => {
    const { view } = world();
    const s = projectSnapshot(viewers.bob, view, CURSOR) as MemberSnapshot;
    expect(() => MemberSnapshot.parse({ ...s, stateVersion: '1' })).toThrow();
    const t = must(s.tokens[0]);
    expect(() => MemberSnapshot.parse({ ...s, tokens: [{ ...t, visibility: 'party' }] })).toThrow();
  });
});

describe('projectSnapshot — scene objects (T2.35)', () => {
  it('members get only party objects on party layers, without visibility or version', () => {
    const { view, objects, canary } = world();
    for (const v of [viewers.bob, viewers.drew, viewers.coDmPlain]) {
      const s = MemberSnapshot.parse(projectSnapshot(v, view, CURSOR));
      expect(s.objects).toEqual([
        {
          id: objects.well.id,
          layerId: objects.well.layer_id,
          kind: 'pin',
          transform: { x: 1.5, y: 1.5, width: 1, height: 1, rotation: 0 },
          properties: { label: 'Well', color: '#ffffff' },
        },
      ]);
      canary.assertAbsent(s, 'member objects');
    }
  });

  it('managers get every drawable object with visibility and version; unknown kinds never', () => {
    const { view, objects } = world();
    const s = ManagerSnapshot.parse(projectSnapshot(viewers.owner, view, CURSOR));
    expect(s.objects.map((o) => o.id).sort()).toEqual(
      [objects.well.id, objects.trap.id, objects.lair.id].sort(),
    );
    expect(s.objects.find((o) => o.id === objects.trap.id)).toMatchObject({
      visibility: 'dm',
      version: 2,
    });
    expect(JSON.stringify(s)).not.toContain('unsupported prop');
  });

  it('stored properties outside the whitelist are not passed through', () => {
    const { view, objects } = world();
    objects.well.properties = { label: 'Well', color: '#ffffff', script: '<img onerror=1>' };
    const s = MemberSnapshot.parse(projectSnapshot(viewers.bob, view, CURSOR));
    expect(JSON.stringify(s)).not.toContain('onerror');
  });
});
