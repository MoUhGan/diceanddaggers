import {
  ManagerSnapshot,
  MemberSnapshot,
  SNAPSHOT_SCHEMA_VERSION,
  type ManagerToken,
  type MemberToken,
  type Snapshot,
} from '@vtt/shared';
import { can, type CampaignAccess } from '../security/capabilities.js';
import { toScene, type LayerRow, type SceneRow } from '../scenes/scene-store.js';

/**
 * THE per-viewer projection (AUTH_AND_PERMISSIONS.md §8, REALTIME_PROTOCOL.md §5,
 * MAP_ENGINE.md §"visibility") — T2.31. Every path that sends live state to a client —
 * REST snapshot now; socket join, fan-out and reconnect later — goes through here.
 *
 * Input is canonical rows (which may contain secrets); output is a strict DTO for one
 * viewer. Rules for a non-manager ("member" view):
 *
 * 1. Only the campaign's ACTIVE, unarchived scene. Anything else → no scene, no tokens.
 * 2. Layers whose `default_visibility` is `dm` are dropped, and so is every token on them.
 * 3. Only tokens with `visibility = 'party'`. `dm` and `conditional` (vision rules arrive
 *    in Phase 5) are absent — not flagged, not counted.
 * 4. No actor links, lock flags, visibility values or global `stateVersion`. A token's
 *    `version` is included only on tokens this viewer controls.
 *
 * Managers (`scenes.manage`: owner DM, co-DM with the `scene.manage` grant) see everything
 * on the scene they ask for. The output is parsed with the strict schema before return,
 * so an accidental extra field fails loudly in tests instead of leaking.
 */

export type TokenRow = {
  id: string;
  layer_id: string;
  actor_id: string | null;
  image_asset_id: string | null;
  label: string;
  position_x: string;
  position_y: string;
  width_cells: string;
  height_cells: string;
  rotation_degrees: string;
  visibility: 'party' | 'dm' | 'conditional';
  is_locked: boolean;
  version: string;
  /** Owner of the linked actor when it is a PC (joined by the loader). */
  actor_owner_profile_id: string | null;
};

export type CanonicalView = {
  campaignId: string;
  stateVersion: number;
  activeSceneId: string | null;
  /** The scene being projected (already chosen by the loader), or null. */
  scene: SceneRow | null;
  /** ALL layers of that scene, including DM-only ones. */
  layers: LayerRow[];
  /** ALL tokens of that scene, including hidden ones. */
  tokens: TokenRow[];
};

export const isManagerView = (a: CampaignAccess) => can(a, 'scenes.manage');

/** Players may move their own tokens; spectators and co-DMs-without-grants may not. */
const movesOwnTokens = (a: CampaignAccess) => a.role === 'player' || isManagerView(a);

export function projectSnapshot(
  access: CampaignAccess,
  view: CanonicalView,
  viewCursor: string,
): Snapshot {
  const viewer = {
    role: access.role,
    canManageScenes: isManagerView(access),
    canMoveOwnedTokens: movesOwnTokens(access),
  };
  const base = {
    campaignId: view.campaignId,
    snapshotSchemaVersion: SNAPSHOT_SCHEMA_VERSION,
    viewCursor,
    viewer,
  };
  const geometry = (t: TokenRow) => ({
    id: t.id,
    layerId: t.layer_id,
    label: t.label,
    position: { x: Number(t.position_x), y: Number(t.position_y) },
    size: { width: Number(t.width_cells), height: Number(t.height_cells) },
    rotation: Number(t.rotation_degrees),
    imageAssetId: t.image_asset_id,
  });

  if (viewer.canManageScenes) {
    const tokens: ManagerToken[] = view.scene
      ? view.tokens.map((t) => ({
          ...geometry(t),
          controlledByViewer: true,
          version: Number(t.version),
          actorId: t.actor_id,
          visibility: t.visibility,
          isLocked: t.is_locked,
        }))
      : [];
    return ManagerSnapshot.parse({
      view: 'manager',
      ...base,
      stateVersion: String(view.stateVersion),
      activeSceneId: view.activeSceneId,
      scene: view.scene ? toScene(view.scene, view.layers) : null,
      tokens,
    });
  }

  const s = view.scene;
  const visibleScene =
    s && !s.is_archived && view.activeSceneId !== null && s.id === view.activeSceneId ? s : null;
  if (!visibleScene) {
    return MemberSnapshot.parse({ view: 'member', ...base, scene: null, tokens: [] });
  }
  const partyLayers = view.layers.filter((l) => l.default_visibility === 'party');
  const partyLayerIds = new Set(partyLayers.map((l) => l.id));
  const tokens: MemberToken[] = view.tokens
    .filter((t) => t.visibility === 'party' && partyLayerIds.has(t.layer_id))
    .map((t) => {
      const controlled =
        access.role === 'player' &&
        !t.is_locked &&
        t.actor_owner_profile_id !== null &&
        t.actor_owner_profile_id === access.profileId;
      return {
        ...geometry(t),
        controlledByViewer: controlled,
        ...(controlled ? { version: Number(t.version) } : {}),
      };
    });
  return MemberSnapshot.parse({
    view: 'member',
    ...base,
    scene: toScene(visibleScene, partyLayers),
    tokens,
  });
}
