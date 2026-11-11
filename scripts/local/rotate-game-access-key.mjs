// Rotate the local game-access signing key (ADR-032, AUTH_AND_PERMISSIONS.md §4.2).
//
//   node scripts/local/rotate-game-access-key.mjs           new key signs; previous key
//                                                            stays VERIFY-ONLY on game-api
//   node scripts/local/rotate-game-access-key.mjs --retire  drop the previous key (wait at
//                                                            least 5 min after rotating, so
//                                                            every old token has expired)
//
// Only managed GAME_ACCESS_JWT_* lines in the git-ignored env files are rewritten; the old
// PRIVATE key is discarded at rotation (only its public half is kept). Restart web and
// game-api afterwards. Prints key ids only, never key material.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

export function newKey(now = new Date()) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const kid = `local-${now.toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`;
  const jwk = publicKey.export({ format: 'jwk' });
  return {
    kid,
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, kid, alg: 'EdDSA', use: 'sig' },
  };
}

/** Pure: returns the new secrets object. */
export function rotate(secrets, key = newKey()) {
  if (!secrets.gameAccess) throw new Error('No current key: run pnpm services:bootstrap first');
  return { ...secrets, gameAccess: key, gameAccessPrevious: secrets.gameAccess.publicJwk };
}

/** Pure: drop the verify-only previous key. */
export function retire(secrets) {
  const rest = { ...secrets };
  delete rest.gameAccessPrevious;
  return rest;
}

/** The JWKS game-api should trust: current first, then the previous (verify-only) key. */
export function jwksFor(secrets) {
  const keys = [secrets.gameAccess.publicJwk];
  if (secrets.gameAccessPrevious) keys.push(secrets.gameAccessPrevious);
  return { keys };
}

/** Replace (or append) KEY=value lines, leaving every other line untouched. */
export function setEnvLines(text, values) {
  let out = text;
  for (const [k, v] of Object.entries(values)) {
    const line = `${k}=${v}`;
    const re = new RegExp(`^${k}=.*$`, 'm');
    out = re.test(out) ? out.replace(re, () => line) : `${out.replace(/\n?$/, '\n')}${line}\n`;
  }
  return out;
}

function main() {
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  const dataRoot = process.env.VTT_DATA_ROOT ?? 'C:\\vtt-data';
  const secretsFile = join(dataRoot, 'secrets', 'local-services.json');
  const before = JSON.parse(readFileSync(secretsFile, 'utf8'));
  const retiring = process.argv.includes('--retire');
  if (retiring && !before.gameAccessPrevious) {
    console.warn('[keys] nothing to retire: there is no previous key');
    return;
  }
  const after = retiring ? retire(before) : rotate(before);
  writeFileSync(secretsFile, JSON.stringify(after, null, 2));

  const jwks = `'${JSON.stringify(jwksFor(after))}'`;
  for (const f of ['.env.local', '.env.test.local', '.env.restore.local']) {
    const p = join(repo, 'apps', 'game-api', f);
    if (existsSync(p)) {
      writeFileSync(p, setEnvLines(readFileSync(p, 'utf8'), { GAME_ACCESS_JWT_PUBLIC_KEYS: jwks }));
    }
  }
  const web = join(repo, 'apps', 'web', '.env.local');
  if (existsSync(web)) {
    const pem = `"${after.gameAccess.privateKeyPem.trim().replace(/\r/g, '').replace(/\n/g, '\\n')}"`;
    writeFileSync(
      web,
      setEnvLines(readFileSync(web, 'utf8'), {
        GAME_ACCESS_JWT_PRIVATE_KEY: pem,
        GAME_ACCESS_JWT_KID: after.gameAccess.kid,
      }),
    );
  }
  const trusted = jwksFor(after)
    .keys.map((k) => k.kid)
    .join(', ');
  console.warn(
    retiring
      ? `[keys] retired ${before.gameAccessPrevious.kid}; game-api now trusts: ${trusted}`
      : `[keys] new signing key ${after.gameAccess.kid}; game-api trusts: ${trusted}`,
  );
  console.warn('[keys] restart web and game-api to apply.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
