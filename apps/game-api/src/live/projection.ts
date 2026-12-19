import {
  effectiveFigure,
  ManagerSnapshot,
  MemberSnapshot,
  SNAPSHOT_SCHEMA_VERSION,
  ManagerSceneObject,
  ManagerToken,
  MemberSceneObject,
  MemberToken,
  PROPERTIES_BY_KIND,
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
  /** Its 3D figure (render_settings.modelId), if one was chosen. */
  model_id?: string | null;
  /** The linked actor's kind (pc, npc…), joined by the loader; null without an actor. */
  actor_kind?: string | null;
  /** The linked character's class label, from its sheet; picks a hero's figure. */
  actor_class?: string | null;
  /** Owner of the linked actor when it is a PC (joined by the loader). */
  actor_owner_profile_id: string | null;
  /** Under fog on its scene (MVP-4), computed by the loader with FOGGED_SQL. */
  fogged?: boolean;
};

/**
 * Fog lite (MVP-4): a token is fogged when its scene has fog on and its CENTER lies outside
 * every revealed rectangle. Needs `t` = tokens and `s` = its scene in the query.
 */
export const FOGGED_SQL = `(s.fog_enabled AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(s.fog_reveals) r
     WHERE t.position_x >= (r->>'x')::numeric AND t.position_x <= (r->>'x')::numeric + (r->>'w')::numeric
       AND t.position_y >= (r->>'y')::numeric AND t.position_y <= (r->>'y')::numeric + (r->>'h')::numeric))`;

/** Under fog, members see a token only when it is their own character's. */
export const clearOfFog = (a: CampaignAccess, t: TokenRow) =>
  !t.fogged || (t.actor_owner_profile_id !== null && t.actor_owner_profile_id === a.profileId);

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
  /** ALL objects of that scene, including hidden ones (T2.35). */
  objects: ObjectRow[];
};

export type ObjectRow = {
  id: string;
  layer_id: string;
  kind: string;
  transform: unknown;
  properties: unknown;
  visibility: 'party' | 'dm';
  version: string;
};

/** Same rule as tokens: a party layer AND party visibility. */
export const memberMaySeeObject = (o: Pick<ObjectRow, 'visibility'>, layerIsParty: boolean) =>
  layerIsParty && o.visibility === 'party';

type Shaped =
  | { kind: 'pin' | 'shape' | 'text'; properties: Record<string, string> }
  | { kind: 'drawing'; properties: { color: string; width: number; points: [number, number][] } };

/**
 * The object's kind + properties re-validated against the Phase 2 whitelist on the way
 * OUT; kinds the client cannot draw yet (prop) are left out of every view.
 */
function shape(o: ObjectRow): Shaped | null {
  if (o.kind === 'drawing') {
    const d = PROPERTIES_BY_KIND.drawing.safeParse(o.properties);
    return d.success ? { kind: 'drawing', properties: d.data } : null;
  }
  if (o.kind !== 'pin' && o.kind !== 'shape' && o.kind !== 'text') return null;
  const props = PROPERTIES_BY_KIND[o.kind].safeParse(o.properties);
  return props.success ? { kind: o.kind, properties: props.data } : null;
}

function transformOf(o: ObjectRow) {
  const t = (o.transform ?? {}) as Record<string, unknown>;
  const n = (k: string, d: number) => (typeof t[k] === 'number' ? (t[k] as number) : d);
  return {
    x: n('x', 0),
    y: n('y', 0),
    width: n('width', 1),
    height: n('height', 1),
    rotation: n('rotation', 0),
  };
}

/** One object for one viewer, or null when they must not know it exists. */
export function projectObject(
  a: CampaignAccess,
  o: ObjectRow,
  layerIsParty: boolean,
): ManagerSceneObject | MemberSceneObject | null {
  const body = shape(o);
  if (!body) return null;
  const base = { id: o.id, layerId: o.layer_id, transform: transformOf(o), ...body };
  if (isManagerView(a)) {
    return ManagerSceneObject.parse({
      ...base,
      visibility: o.visibility,
      version: Number(o.version),
    });
  }
  return memberMaySeeObject(o, layerIsParty) ? MemberSceneObject.parse(base) : null;
}

export const isManagerView = (a: CampaignAccess) => can(a, 'scenes.manage');

/** Players may move their own tokens; spectators and co-DMs-without-grants may not. */
const movesOwnTokens = (a: CampaignAccess) => a.role === 'player' || isManagerView(a);

/** Rule 2 + 3: may a NON-manager ever see this token (given its layer's visibility)? */
export const memberMaySee = (t: Pick<TokenRow, 'visibility'>, layerIsParty: boolean) =>
  layerIsParty && t.visibility === 'party';

/** May this player move this token (their own PC, unlocked)? Managers always may. */
export const controls = (a: CampaignAccess, t: TokenRow) =>
  isManagerView(a) ||
  (a.role === 'player' &&
    !t.is_locked &&
    t.actor_owner_profile_id !== null &&
    t.actor_owner_profile_id === a.profileId);

const geometry = (t: TokenRow) => ({
  id: t.id,
  layerId: t.layer_id,
  label: t.label,
  position: { x: Number(t.position_x), y: Number(t.position_y) },
  size: { width: Number(t.width_cells), height: Number(t.height_cells) },
  rotation: Number(t.rotation_degrees),
  imageAssetId: t.image_asset_id,
  // Its chosen figure, or for a creature the one its name suggests (owner request 2026-12-16).
  modelId: effectiveFigure(t.model_id, t.label, t.actor_kind === 'pc', t.actor_class),
});

export function toManagerToken(t: TokenRow): ManagerToken {
  return {
    ...geometry(t),
    controlledByViewer: true,
    version: Number(t.version),
    actorId: t.actor_id,
    visibility: t.visibility,
    isLocked: t.is_locked,
  };
}

/** Rule 4: geometry only; `version` only on a token this viewer controls. */
export function toMemberToken(a: CampaignAccess, t: TokenRow): MemberToken {
  const controlled = controls(a, t);
  return {
    ...geometry(t),
    controlledByViewer: controlled,
    ...(controlled ? { version: Number(t.version), actorId: t.actor_id } : {}),
  };
}

/** One token for one viewer, or null when they must not know it exists. */
export function projectToken(
  a: CampaignAccess,
  t: TokenRow,
  layerIsParty: boolean,
): ManagerToken | MemberToken | null {
  if (isManagerView(a)) return ManagerToken.parse(toManagerToken(t));
  return memberMaySee(t, layerIsParty) && clearOfFog(a, t)
    ? MemberToken.parse(toMemberToken(a, t))
    : null;
}

export function projectSnapshot(
  access: CampaignAccess,
  view: CanonicalView,
  viewCursor: string,
  /** The viewer's own chosen, playable character (T2.17). */
  character: { id: string; name: string } | null = null,
): Snapshot {
  const viewer = {
    role: access.role,
    canManageScenes: isManagerView(access),
    canMoveOwnedTokens: movesOwnTokens(access),
    character,
  };
  const base = {
    campaignId: view.campaignId,
    snapshotSchemaVersion: SNAPSHOT_SCHEMA_VERSION,
    viewCursor,
    viewer,
  };

  if (viewer.canManageScenes) {
    return ManagerSnapshot.parse({
      view: 'manager',
      ...base,
      stateVersion: String(view.stateVersion),
      activeSceneId: view.activeSceneId,
      scene: view.scene ? toScene(view.scene, view.layers, true) : null,
      tokens: view.scene ? view.tokens.map(toManagerToken) : [],
      objects: view.scene
        ? view.objects.flatMap((o) => {
            const x = projectObject(access, o, true);
            return x ? [x] : [];
          })
        : [],
    });
  }

  const s = view.scene;
  const visibleScene =
    s && !s.is_archived && view.activeSceneId !== null && s.id === view.activeSceneId ? s : null;
  if (!visibleScene) {
    return MemberSnapshot.parse({ view: 'member', ...base, scene: null, tokens: [], objects: [] });
  }
  const partyLayers = view.layers.filter((l) => l.default_visibility === 'party');
  const partyLayerIds = new Set(partyLayers.map((l) => l.id));
  return MemberSnapshot.parse({
    view: 'member',
    ...base,
    scene: toScene(visibleScene, partyLayers),
    tokens: view.tokens
      .filter((t) => memberMaySee(t, partyLayerIds.has(t.layer_id)) && clearOfFog(access, t))
      .map((t) => toMemberToken(access, t)),
    objects: view.objects.flatMap((o) => {
      const x = projectObject(access, o, partyLayerIds.has(o.layer_id));
      return x ? [x] : [];
    }),
  });
}
