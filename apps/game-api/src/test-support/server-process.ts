import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { AUDIENCE, ISSUER, type TestKey } from '../security/test-tokens.js';

/**
 * Run the REAL game-api entry point (`src/server.ts`) as a separate process against the
 * local test environment, trusting a throwaway test key. TEST-ONLY.
 */

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() =>
        typeof addr === 'object' && addr ? resolve(addr.port) : reject(new Error('no port')),
      );
    });
  });
}

export type ServerProcess = { url: string; child: ChildProcess; stop(): Promise<number | null> };

export async function startServer(key: TestKey, port?: number): Promise<ServerProcess> {
  const p = port ?? (await freePort());
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd,
    env: {
      ...process.env,
      GAME_API_PORT: String(p),
      LOG_LEVEL: 'warn',
      GAME_ACCESS_JWT_PUBLIC_KEYS: JSON.stringify({ keys: [key.jwk] }),
      GAME_ACCESS_JWT_ISSUER: ISSUER,
      GAME_ACCESS_JWT_AUDIENCE: AUDIENCE,
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let output = '';
  child.stdout?.on('data', (d: Buffer) => (output += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (output += d.toString()));
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  const url = `http://127.0.0.1:${p}`;

  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      if ((await fetch(`${url}/health/ready`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (child.exitCode !== null || Date.now() > deadline) {
      child.kill();
      throw new Error(`game-api did not become ready:\n${output.slice(-2000)}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  return {
    url,
    child,
    async stop() {
      if (child.exitCode !== null) return child.exitCode;
      if (process.platform === 'win32') child.send('shutdown');
      else child.kill('SIGTERM');
      return exited;
    },
  };
}
