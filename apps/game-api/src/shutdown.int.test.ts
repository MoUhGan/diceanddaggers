/**
 * T0.11 / T0.31 — real-process graceful shutdown. Starts the actual server entry point
 * (src/server.ts via tsx) against the local test services, then asks it to stop:
 *   - Linux/macOS (CI, Railway): a real SIGTERM.
 *   - Windows: the IPC "shutdown" message (Windows cannot deliver SIGTERM to another
 *     process); it runs the same shutdown() function.
 * Expect: liveness up, then a clean exit 0 with "shutdown complete" and the port freed.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

async function freePort(): Promise<number> {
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

async function waitForLive(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not become live');
}

it('drains and exits 0 on a shutdown request, then stops listening', async () => {
  const port = await freePort();
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd,
    env: { ...process.env, GAME_API_PORT: String(port), LOG_LEVEL: 'info' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let output = '';
  child.stdout?.on('data', (d: Buffer) => (output += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (output += d.toString()));
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));

  try {
    await waitForLive(`http://127.0.0.1:${port}/health/live`, 20_000);
    const ready = await fetch(`http://127.0.0.1:${port}/health/ready`);
    expect(ready.status).toBe(200);

    if (process.platform === 'win32') child.send('shutdown');
    else child.kill('SIGTERM');

    const code = await exited;
    expect(code).toBe(0);
    expect(output).toContain('shutdown requested');
    expect(output).toContain('shutdown complete');
    await expect(fetch(`http://127.0.0.1:${port}/health/live`)).rejects.toThrow();
  } finally {
    if (child.exitCode === null) child.kill();
  }
}, 40_000);
