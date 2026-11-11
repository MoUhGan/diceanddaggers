import {
  SceneActivateCommand,
  TOKEN_EVENTS,
  TokenCreateCommand,
  TokenDeleteCommand,
  TokenMoveCommand,
  TokenUpdateCommand,
  type TokenEvent,
  type TokenRemovedEvent,
} from '@vtt/shared';
import { projectToken } from '../live/projection.js';
import { sceneActivate } from '../live/scene-commands.js';
import {
  tokenCreate,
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

export const LIVE_COMMANDS: LiveCommand[] = [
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
    schema: TokenMoveCommand,
    spec: tokenMove,
    fanout: (p, { cmd, committedVersion, data }) =>
      p.publish(
        cmd.campaignId,
        committedVersion,
        tokenProjector(cmd.campaignId, data, TOKEN_EVENTS.moved),
      ),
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
];
