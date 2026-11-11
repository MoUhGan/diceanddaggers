/** Placeholder (non-secret) config that satisfies the env schema in unit tests. */
export const BASE_TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  WEB_ORIGIN: 'http://localhost:3000',
  DATABASE_URL: 'postgres://placeholder_user:placeholder_pw@127.0.0.1:5432/vtt_test',
  S3_ENDPOINT: 'http://127.0.0.1:8333',
  S3_REGION: 'us-east-1',
  S3_BUCKET: 'vtt-local-test',
  S3_ACCESS_KEY_ID: 'PLACEHOLDERKEY',
  S3_SECRET_ACCESS_KEY: 'placeholder-secret',
  // Well-formed but meaningless public key (no matching private key exists).
  GAME_ACCESS_JWT_PUBLIC_KEYS: JSON.stringify({
    keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'A'.repeat(43), kid: 'test-key', alg: 'EdDSA' }],
  }),
  GAME_ACCESS_JWT_ISSUER: 'http://localhost:3000',
  GAME_ACCESS_JWT_AUDIENCE: 'dnd-vtt-game-api',
};
