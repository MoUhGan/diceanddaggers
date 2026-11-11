import { createPrivateKey } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// The real rotation script's pure functions (plain JS module).
import {
  jwksFor,
  newKey,
  retire,
  rotate,
  setEnvLines,
  type GameAccessKey as ScriptKey,
  type KeySecrets as Secrets,
} from '../../../../scripts/local/rotate-game-access-key.mjs';
import { createGameAccessVerifier } from './game-access.js';
import { AUDIENCE, ISSUER, signTestToken, type TestKey } from './test-tokens.js';

const asTestKey = (k: ScriptKey): TestKey => ({
  kid: k.kid,
  privateKey: createPrivateKey(k.privateKeyPem),
  jwk: { kty: 'OKP', crv: 'Ed25519', x: k.publicJwk.x, kid: k.kid },
});

function verifierFor(secrets: Secrets) {
  const { keys } = jwksFor(secrets) as { keys: ScriptKey['publicJwk'][] };
  return createGameAccessVerifier(
    {
      publicKeys: keys.map((k) => ({
        kty: 'OKP' as const,
        crv: 'Ed25519' as const,
        x: k.x,
        kid: k.kid,
      })),
      issuer: ISSUER,
      audience: AUDIENCE,
    },
    async () => ({ profileId: 'p1' }),
  );
}

const works = (v: ReturnType<typeof verifierFor>, token: string) =>
  v.verifyToken(token).then(
    () => true,
    () => false,
  );

describe('game-access key rotation (T1.09)', () => {
  it('rotate → old and new tokens both verify; retire → only new tokens verify', async () => {
    const original = newKey() as ScriptKey;
    let secrets: Secrets = { gameAccess: original };
    const oldToken = await signTestToken({ key: asTestKey(original), sid: 'session-1' });
    expect(await works(verifierFor(secrets), oldToken)).toBe(true);

    secrets = rotate(secrets) as Secrets;
    expect(secrets.gameAccess.kid).not.toBe(original.kid);
    expect(secrets.gameAccessPrevious).toEqual(original.publicJwk);
    expect(JSON.stringify(secrets)).not.toContain(original.privateKeyPem); // old private key gone
    const newToken = await signTestToken({ key: asTestKey(secrets.gameAccess), sid: 'session-1' });
    const during = verifierFor(secrets);
    expect(await works(during, oldToken)).toBe(true); // still-valid tokens survive the rotation
    expect(await works(during, newToken)).toBe(true);

    secrets = retire(secrets) as Secrets;
    const after = verifierFor(secrets);
    expect(await works(after, oldToken)).toBe(false);
    expect(await works(after, newToken)).toBe(true);
  });

  it('rewrites only managed env lines and preserves everything else', () => {
    const before = 'A=1\nGAME_ACCESS_JWT_KID=old\n# keep me\nB=2\n';
    const after = setEnvLines(before, { GAME_ACCESS_JWT_KID: 'new', GAME_ACCESS_JWT_ISSUER: 'x' });
    expect(after).toBe('A=1\nGAME_ACCESS_JWT_KID=new\n# keep me\nB=2\nGAME_ACCESS_JWT_ISSUER=x\n');
  });
});
