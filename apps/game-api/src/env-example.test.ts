import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ENV_KEYS, SECRET_ENV_KEYS, loadEnv } from './env.js';

// T0.17: the committed template must document every variable game-api reads and
// must hold only placeholders for secrets.
const examplePath = new URL('../../../.env.example', import.meta.url);
const raw = readFileSync(examplePath, 'utf8');
const example = parseEnv(raw);

describe('.env.example (T0.17)', () => {
  it('documents every variable game-api reads', () => {
    const missing = ENV_KEYS.filter((k) => !(k in example) && k !== 'PORT');
    expect(missing).toEqual([]);
  });

  it('holds only <placeholders> for secret values', () => {
    for (const key of SECRET_ENV_KEYS) {
      expect(example[key], key).toMatch(/<[a-z-]+>/);
    }
  });

  it('contains nothing that looks like a real credential', () => {
    // Long random hex/base64 runs are what bootstrap generates for real secrets.
    expect(raw).not.toMatch(/[0-9a-f]{32,}/i);
    expect(raw).not.toMatch(/VTTLOCAL[A-Z0-9]{8,}/);
    expect(raw).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----/);
  });

  it('describes a configuration that passes validation once placeholders are filled', () => {
    const filled = Object.fromEntries(
      Object.entries(example).map(([k, v]) => [k, (v ?? '').replace(/<[a-z-]+>/g, 'x')]),
    );
    filled.GAME_ACCESS_JWT_PUBLIC_KEYS = JSON.stringify({
      keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'A'.repeat(43), kid: 'example' }],
    });
    expect(() => loadEnv(filled)).not.toThrow();
  });

  it('never exposes a server-only name through NEXT_PUBLIC_', () => {
    const publicKeys = Object.keys(example).filter((k) => k.startsWith('NEXT_PUBLIC_'));
    expect(publicKeys).toEqual(['NEXT_PUBLIC_GAME_API_URL']);
  });
});
