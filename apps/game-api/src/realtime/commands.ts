import {
  FOG_EVENTS,
  FogUpdateCommand,
  type FogChangedEvent,
  COMBAT_EVENTS,
  CombatActCommand,
  type CombatUpdatedEvent,
  CHAT_EVENTS,
  ChatSendCommand,
  type ChatMessageEvent,
  ROLL_EVENTS,
  RollRequestCommand,
  type RollRecordedEvent,
  LayerUpdateCommand,
  OBJECT_EVENTS,
  ObjectCreateCommand,
  ObjectDeleteCommand,
  ObjectUpdateCommand,
  SceneActivateCommand,
  TOKEN_EVENTS,
  TokenCreateCommand,
  TokenDeleteCommand,
  TokenMoveCommand,
  TokenPlaceOwnCommand,
  TokenUpdateCommand,
  type TokenEvent,
  type TokenRemovedEvent,
  type LayerUpdatedEvent,
  type SceneObjectEvent,
  type SceneObjectRemovedEvent,
} from '@vtt/shared';
import {
  layerUpdate,
  objectCreate,
  objectDelete,
  objectUpdate,
  type LayerChange,
  type ObjectChange,
} from '../live/object-commands.js';
import { projectObject, projectToken } from '../live/projection.js';
import { canSeeMessage, chatSend } from '../live/chat-commands.js';
import { combatAct, managesCombat, projectCombat } from '../live/combat-commands.js';
import { fogUpdate } from '../live/fog-commands.js';
import { canSeeRoll, rollRequest } from '../live/roll-commands.js';
import { sceneActivate } from '../live/scene-commands.js';
import {
  tokenCreate,
  tokenPlaceOwn,
  tokenDelete,
  tokenMove,
  tokenUpdate,
  type TokenChange,
} from '../live/token-commands.js';
import { defineLiveCommand, type LiveCommand, type Projector } from './live-rooms.js';

/**
 * The registry of durable socket commands and their per-viewer fan-out (T2.32–T2.34).
 *
 * Token fan-out compares what THIS viewer could see before and after the commit:
 *   both  → `token.moved` / `token.updated` with the token projected for them
 *   after → `token.created`  (placed, or revealed to them)
 *   before→ `token.deleted`  (removed, or hidden from them) — id only
 *   none  → nothing at all (a hidden token's changes leave no trace for members)
 * Only viewers looking at that scene are addressed; members only ever look at the active one.
 */

function tokenProjector(campaignId: string, change: TokenChange, both: string): Projector {
  return (v) => {
    if (v.sceneId !== change.sceneId) return null;
    if (!v.manager && v.activeSceneId !== change.sceneId) return null;
    const before =
      change.before && projectToken(v.access, change.before, change.before.layer_party);
    const after = change.after && projectToken(v.access, change.after, change.after.layer_party);
    if (after) {
      return {
        kind: 'event',
        name: before ? both : TOKEN_EVENTS.created,
        payload: {
          protocolVersion: 1,
          campaignId,
          sceneId: change.sceneId,
          token: after,
        } satisfies TokenEvent,
      };
    }
    if (before) {
      return {
        kind: 'event',
        name: TOKEN_EVENTS.deleted,
        payload: {
          protocolVersion: 1,
          campaignId,
          sceneId: change.sceneId,
          tokenId: before.id,
        } satisfies TokenRemovedEvent,
      };
    }
    return null;
  };
}

/** Same appear / change / disappear logic as tokens (T2.35). */
function objectProjector(campaignId: string, change: ObjectChange, both: string): Projector {
  return (v) => {
    if (v.sceneId !== change.sceneId) return null;
    if (!v.manager && v.activeSceneId !== change.sceneId) return null;
    const before =
      change.before && projectObject(v.access, change.before, change.before.layer_party);
    const after = change.after && projectObject(v.access, change.after, change.after.layer_party);
    if (after) {
      return {
        kind: 'event',
        name: before ? both : OBJECT_EVENTS.created,
        payload: {
          protocolVersion: 1,
          campaignId,
          sceneId: change.sceneId,
          object: after,
        } satisfies SceneObjectEvent,
      };
    }
    if (before) {
      return {
        kind: 'event',
        name: OBJECT_EVENTS.deleted,
        payload: {
          protocolVersion: 1,
          campaignId,
          sceneId: change.sceneId,
          objectId: before.id,
        } satisfies SceneObjectRemovedEvent,
      };
    }
    return null;
  };
}

/** A lock change on a layer the viewer can see (members never see the gm layer). */
function layerProjector(campaignId: string, change: LayerChange): Projector {
  return (v) => {
    if (v.sceneId !== change.sceneId) return null;
    if (!v.manager && (!change.layerParty || v.activeSceneId !== change.sceneId)) return null;
    return {
      kind: 'event',
      name: OBJECT_EVENTS.layerUpdated,
      payload: {
        protocolVersion: 1,
        campaignId,
        sceneId: change.sceneId,
        layerId: change.layerId,
        isLocked: change.isLocked,
      } satisfies LayerUpdatedEvent,
    };
  };
}

export const LIVE_COMMANDS: LiveCommand[] = [
  defineLiveCommand({
    schema: FogUpdateCommand,
    spec: fogUpdate,
    // Managers looking at the scene get the new fog; players on it get a fresh view, so
    // tokens that left or entered the fog appear or vanish exactly as the server decides.
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(cmd.campaignId, committedVersion, (v) => {
        if (v.manager) {
          if (v.sceneId !== data.sceneId) return null;
          return {
            kind: 'event',
            name: FOG_EVENTS.changed,
            payload: {
              protocolVersion: 1,
              campaignId: cmd.campaignId,
              sceneId: data.sceneId,
              fog: data.fog,
            } satisfies FogChangedEvent,
          };
        }
        return v.activeSceneId === data.sceneId
          ? { kind: 'snapshot', name: FOG_EVENTS.refreshed }
          : null;
      }),
  }),
  defineLiveCommand({
    schema: CombatActCommand,
    spec: combatAct,
    // Everyone joined gets the combat as they may see it (or null when it ended).
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(cmd.campaignId, committedVersion, (v) => ({
        kind: 'event',
        name: COMBAT_EVENTS.updated,
        payload: {
          protocolVersion: 1,
          campaignId: cmd.campaignId,
          combat: data ? projectCombat(data, v.access) : null,
          // The bulk initiative dice: only for those who run the fight (hidden monsters).
          ...(data?.initiativeThrow && managesCombat(v.access)
            ? { initiativeThrow: data.initiativeThrow }
            : {}),
        } satisfies CombatUpdatedEvent,
        // A resolved attack's rolls: the dice and result cards (Phase B).
        also: (data?.newRolls ?? [])
          .filter((roll) =>
            canSeeRoll(v.access, {
              rollMode: roll.rollMode,
              rolledByProfileId: roll.rolledBy.profileId,
            }),
          )
          .map((roll) => ({
            name: ROLL_EVENTS.recorded,
            payload: {
              protocolVersion: 1,
              campaignId: cmd.campaignId,
              roll,
            } satisfies RollRecordedEvent,
          })),
      })),
  }),
  defineLiveCommand({
    schema: ChatSendCommand,
    spec: chatSend,
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(cmd.campaignId, committedVersion, (v) =>
        canSeeMessage(v.profileId, {
          fromProfileId: data.from.profileId,
          toProfileId: data.to?.profileId ?? null,
        })
          ? {
              kind: 'event',
              name: CHAT_EVENTS.message,
              payload: {
                protocolVersion: 1,
                campaignId: cmd.campaignId,
                message: data,
              } satisfies ChatMessageEvent,
            }
          : null,
      ),
  }),
  defineLiveCommand({
    schema: RollRequestCommand,
    spec: rollRequest,
    // Every joined viewer allowed to read this roll, whatever scene they look at.
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(cmd.campaignId, committedVersion, (v) =>
        canSeeRoll(v.access, {
          rollMode: data.rollMode,
          rolledByProfileId: data.rolledBy.profileId,
        })
          ? {
              kind: 'event',
              name: ROLL_EVENTS.recorded,
              payload: {
                protocolVersion: 1,
                campaignId: cmd.campaignId,
                roll: data,
              } satisfies RollRecordedEvent,
            }
          : null,
      ),
  }),
  defineLiveCommand({
    schema: SceneActivateCommand,
    spec: sceneActivate,
    // Everyone's view resets to the new active scene, each through a fresh snapshot.
    fanout: (p, { cmd, committedVersion }) =>
      p.publish(cmd.campaignId, committedVersion, () => ({
        kind: 'snapshot',
        name: 'scene.activated',
      })),
  }),
  defineLiveCommand({
    schema: TokenCreateCommand,
    spec: tokenCreate,
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(
        cmd.campaignId,
        committedVersion,
        tokenProjector(cmd.campaignId, data, TOKEN_EVENTS.created),
      ),
  }),
  defineLiveCommand({
    schema: TokenPlaceOwnCommand,
    spec: tokenPlaceOwn,
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(
        cmd.campaignId,
        committedVersion,
        tokenProjector(cmd.campaignId, data, TOKEN_EVENTS.created),
      ),
  }),
  defineLiveCommand({
    schema: TokenMoveCommand,
    spec: tokenMove,
    // A move that spent combat movement also brings everyone the updated combat.
    fanout: (p, { cmd, committedVersion, data }) => {
      const base = tokenProjector(cmd.campaignId, data, TOKEN_EVENTS.moved);
      const combat = data.combat;
      p.publish(
        cmd.campaignId,
        committedVersion,
        !combat
          ? base
          : (v) => {
              const update = {
                name: COMBAT_EVENTS.updated,
                payload: {
                  protocolVersion: 1,
                  campaignId: cmd.campaignId,
                  combat: projectCombat(combat, v.access),
                } satisfies CombatUpdatedEvent,
              };
              const e = base(v);
              if (!e) return { kind: 'event', ...update };
              return e.kind === 'event' ? { ...e, also: [update] } : e;
            },
      );
    },
  }),
  defineLiveCommand({
    schema: TokenUpdateCommand,
    spec: tokenUpdate,
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(
        cmd.campaignId,
        committedVersion,
        tokenProjector(cmd.campaignId, data, TOKEN_EVENTS.updated),
      ),
  }),
  defineLiveCommand({
    schema: TokenDeleteCommand,
    spec: tokenDelete,
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(
        cmd.campaignId,
        committedVersion,
        tokenProjector(cmd.campaignId, data, TOKEN_EVENTS.deleted),
      ),
  }),
  defineLiveCommand({
    schema: ObjectCreateCommand,
    spec: objectCreate,
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(
        cmd.campaignId,
        committedVersion,
        objectProjector(cmd.campaignId, data, OBJECT_EVENTS.created),
      ),
  }),
  defineLiveCommand({
    schema: ObjectUpdateCommand,
    spec: objectUpdate,
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(
        cmd.campaignId,
        committedVersion,
        objectProjector(cmd.campaignId, data, OBJECT_EVENTS.updated),
      ),
  }),
  defineLiveCommand({
    schema: ObjectDeleteCommand,
    spec: objectDelete,
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(
        cmd.campaignId,
        committedVersion,
        objectProjector(cmd.campaignId, data, OBJECT_EVENTS.deleted),
      ),
  }),
  defineLiveCommand({
    schema: LayerUpdateCommand,
    spec: layerUpdate,
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(cmd.campaignId, committedVersion, layerProjector(cmd.campaignId, data)),
  }),
];
