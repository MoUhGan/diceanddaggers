/**
 * @vtt/shared — runtime-validated contracts shared by web and game-api.
 * Contracts are added only as their work packages activate (see TASKS.md).
 */

/** Realtime/REST protocol version (REALTIME_PROTOCOL.md §6). */
export const PROTOCOL_VERSION = 1 as const;

export * from './assets';
export * from './campaigns';
export * from './http';
export * from './invites';
export * from './members';
export * from './me';
export * from './realtime';
export * from './scenes';
export * from './snapshot';
export * from './tokens';
export * from './actors';
export * from './objects';
export * from './characters';
export * from './dice';
export * from './chat';
export * from './combat';
export * from './fog';
export * from './party-health';
export * from './ping';
export * from './story';
export * from './story-forge';
export * from './scene-helper';
export * from './hero-portrait';
export * from './homebrew';
export * from './token-models';
export * from './token-model-catalog';
export * from './token-model-match';
export * from './scene-starts';
export * from './backpack';
export * from './character-file';
