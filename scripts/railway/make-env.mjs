// Gate C/D helper: write the Railway variables for the hosted `web` and `game-api` services.
//
//   node scripts/railway/make-env.mjs
//
// Generates FRESH hosted secrets (never the local ones): Better Auth secret, invite-code key
// and the Ed25519 game-access key pair (ADR-032). Optional AI/voice keys are copied from the
// local apps/game-api/.env.local when present. Database and bucket values are Railway
// reference variables, resolved by Railway itself.
//
// Output goes OUTSIDE the repository (C:\vtt-data\secrets\railway\) as two files to paste into
// each service's Variables -> Raw Editor. Nothing secret is printed to the console.
// Re-running overwrites the files with NEW secrets (which signs everyone out once pasted).
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

const OUT = process.env.VTT_RAILWAY_SECRETS_DIR ?? 'C:\\vtt-data\\secrets\\railway';
const LOCAL_API_ENV = new URL('../../apps/game-api/.env.local', import.meta.url);

// Railway service names these references depend on (create them with exactly these names).
const WEB = 'web';
const API = 'game-api';
const PG = 'Postgres';
const BUCKET = 'assets';

const rand = (bytes) => randomBytes(bytes).toString('base64url');
const kid = `railway-${new Date().toISOString().slice(0, 10)}-${rand(3)}`;
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const pemOneLine = privateKey
  .export({ type: 'pkcs8', format: 'pem' })
  .toString()
  .trim()
  .split('\n')
  .join('\\n');
const jwks = JSON.stringify({
  keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'EdDSA', use: 'sig' }],
});

const local = existsSync(LOCAL_API_ENV) ? parseEnv(readFileSync(LOCAL_API_ENV, 'utf8')) : {};
const optional = [
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
  'OPENAI_IMAGE_MODEL',
  'ELEVENLABS_API_KEY',
  'ELEVENLABS_VOICE_ID',
  'ELEVENLABS_MODEL',
  'ELEVENLABS_MIRROR_VOICE_ID',
].filter((k) => local[k]);

const webOrigin = `https://\${{${WEB}.RAILWAY_PUBLIC_DOMAIN}}`;
const apiOrigin = `https://\${{${API}.RAILWAY_PUBLIC_DOMAIN}}`;
const line = (k, v) => `${k}='${v}'`;

const web = [
  line('NODE_ENV', 'production'),
  line('DATABASE_URL', `\${{${PG}.DATABASE_URL}}`),
  line('BETTER_AUTH_SECRET', rand(48)),
  line('BETTER_AUTH_URL', webOrigin),
  line('NEXT_PUBLIC_GAME_API_URL', apiOrigin),
  line('GAME_ACCESS_JWT_PRIVATE_KEY', pemOneLine),
  line('GAME_ACCESS_JWT_KID', kid),
  line('GAME_ACCESS_JWT_ISSUER', webOrigin),
  line('GAME_ACCESS_JWT_AUDIENCE', 'dnd-vtt-game-api'),
  '# Gmail: use an App Password (Google Account -> Security -> App passwords), not your password.',
  line('SMTP_HOST', 'smtp.gmail.com'),
  line('SMTP_PORT', '587'),
  line('SMTP_USER', 'REPLACE_WITH_YOUR_GMAIL_ADDRESS'),
  line('SMTP_PASSWORD', 'REPLACE_WITH_YOUR_16_LETTER_APP_PASSWORD'),
  line('MAIL_FROM', 'Dice & Daggers <REPLACE_WITH_YOUR_GMAIL_ADDRESS>'),
];

const api = [
  line('NODE_ENV', 'production'),
  line('GAME_API_HOST', '::'),
  line('LOG_LEVEL', 'info'),
  line('WEB_ORIGIN', webOrigin),
  line('DATABASE_URL', `\${{${PG}.DATABASE_URL}}`),
  line('S3_ENDPOINT', `\${{${BUCKET}.ENDPOINT}}`),
  line('S3_REGION', `\${{${BUCKET}.REGION}}`),
  line('S3_BUCKET', `\${{${BUCKET}.BUCKET}}`),
  line('S3_ACCESS_KEY_ID', `\${{${BUCKET}.ACCESS_KEY_ID}}`),
  line('S3_SECRET_ACCESS_KEY', `\${{${BUCKET}.SECRET_ACCESS_KEY}}`),
  line('S3_FORCE_PATH_STYLE', 'false'),
  line('GAME_ACCESS_JWT_PUBLIC_KEYS', jwks),
  line('GAME_ACCESS_JWT_ISSUER', webOrigin),
  line('GAME_ACCESS_JWT_AUDIENCE', 'dnd-vtt-game-api'),
  line('INVITE_CODE_KEY', rand(48)),
  ...optional.map((k) => line(k, local[k])),
];

mkdirSync(OUT, { recursive: true });
const header = (svc) =>
  `# Railway variables for the "${svc}" service. SECRET: paste into Railway, never commit or share.\n`;
writeFileSync(join(OUT, 'web.env'), header(WEB) + web.join('\n') + '\n', { mode: 0o600 });
writeFileSync(join(OUT, 'game-api.env'), header(API) + api.join('\n') + '\n', { mode: 0o600 });

console.warn(`Wrote ${join(OUT, 'web.env')} and ${join(OUT, 'game-api.env')}`);
console.warn(`Copied optional AI/voice settings: ${optional.length ? optional.join(', ') : 'none'}`);
console.warn('Next: fill in the three REPLACE_WITH_... values in web.env (Gmail).');
