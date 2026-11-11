// Generate one Ed25519 signing key for game-access JWTs (ADR-032) and print it as JSON:
//   { kid, privateKeyPem, publicJwk }
// Used by scripts/local/bootstrap.ps1 (Windows PowerShell 5.1 has no Ed25519) and by
// scripts/ci/setup-services.sh. Output goes straight into the secrets store; never commit it.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import process from 'node:process';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const kid = `local-${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`;
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const jwk = publicKey.export({ format: 'jwk' });
process.stdout.write(
  JSON.stringify({
    kid,
    privateKeyPem,
    publicJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, kid, alg: 'EdDSA', use: 'sig' },
  }),
);
