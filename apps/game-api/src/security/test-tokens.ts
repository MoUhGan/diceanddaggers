// TEST HELPER ONLY — real Ed25519 keys and signed game-access tokens for unit and
// integration tests. Never imported by production code.
import { generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto';
import { SignJWT } from 'jose';
import type { Env, PublicEd25519Jwk } from '../env.js';

export const ISSUER = 'http://localhost:3000';
export const AUDIENCE = 'dnd-vtt-game-api';

export type TestKey = { kid: string; privateKey: KeyObject; jwk: PublicEd25519Jwk };

export function newTestKey(kid = `k-${randomUUID().slice(0, 8)}`): TestKey {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const jwk = publicKey.export({ format: 'jwk' });
  return { kid, privateKey, jwk: { kty: 'OKP', crv: 'Ed25519', x: jwk.x ?? '', kid } };
}

export function gameAccessConfig(...keys: TestKey[]): Env['gameAccess'] {
  return { publicKeys: keys.map((k) => k.jwk), issuer: ISSUER, audience: AUDIENCE };
}

export type TokenOptions = {
  key: TestKey;
  sub?: string;
  sid?: string;
  iss?: string;
  aud?: string;
  /** Seconds relative to now. */
  iat?: number;
  nbf?: number;
  exp?: number;
  kid?: string;
  omit?: ('sid' | 'jti')[];
};

export async function signTestToken(o: TokenOptions): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const claims: Record<string, unknown> = {};
  if (!o.omit?.includes('sid')) claims.sid = o.sid ?? 'session-1';
  let jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA', kid: o.kid ?? o.key.kid, typ: 'JWT' })
    .setIssuer(o.iss ?? ISSUER)
    .setAudience(o.aud ?? AUDIENCE)
    .setSubject(o.sub ?? 'user-1')
    .setIssuedAt(now + (o.iat ?? 0))
    .setNotBefore(now + (o.nbf ?? 0))
    .setExpirationTime(now + (o.exp ?? 300));
  if (!o.omit?.includes('jti')) jwt = jwt.setJti(randomUUID());
  return jwt.sign(o.key.privateKey);
}
