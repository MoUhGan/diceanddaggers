// Types for the pure helpers in rotate-game-access-key.mjs (used by tests).
export type GameAccessKey = {
  kid: string;
  privateKeyPem: string;
  publicJwk: { kty: 'OKP'; crv: 'Ed25519'; x: string; kid: string; alg: 'EdDSA'; use: 'sig' };
};
export type KeySecrets = {
  gameAccess: GameAccessKey;
  gameAccessPrevious?: GameAccessKey['publicJwk'];
  [other: string]: unknown;
};
export function newKey(now?: Date): GameAccessKey;
export function rotate(secrets: KeySecrets, key?: GameAccessKey): KeySecrets;
export function retire(secrets: KeySecrets): KeySecrets;
export function jwksFor(secrets: KeySecrets): { keys: GameAccessKey['publicJwk'][] };
export function setEnvLines(text: string, values: Record<string, string>): string;
