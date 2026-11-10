import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/** Local data root (outside the repository). */
export const DATA_ROOT =
  process.env.VTT_DATA_ROOT ??
  (process.platform === 'win32' ? 'C:\\vtt-data' : join(tmpdir(), 'vtt-data'));
export const BACKUP_ROOT = process.env.VTT_BACKUP_ROOT ?? join(DATA_ROOT, 'backups');

/** Directory holding pg_dump / pg_restore (must match the server's major version). */
export const PG_BIN =
  process.env.PG_BIN ??
  (process.platform === 'win32' ? 'C:\\Program Files\\PostgreSQL\\17\\bin' : '');

export function pgTool(name: 'pg_dump' | 'pg_restore'): string {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  return PG_BIN ? join(PG_BIN, exe) : exe;
}

export type PgConn = {
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
};

/** Split a URL so the password travels via PGPASSWORD, never on a command line. */
export function parsePgUrl(url: string): PgConn {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: u.port || '5432',
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ''),
  };
}

export function isLoopbackHost(host: string): boolean {
  return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);
}

/** Run a PostgreSQL client tool; returns stdout. Output never includes the password. */
export async function runPgTool(
  tool: 'pg_dump' | 'pg_restore',
  args: string[],
  conn: PgConn,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(pgTool(tool), args, {
      env: { ...process.env, PGPASSWORD: conn.password, PGCONNECT_TIMEOUT: '5' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (err += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out);
      else
        reject(
          new Error(`${tool} failed (exit ${code}): ${err.trim().split('\n').slice(-3).join(' ')}`),
        );
    });
  });
}

export async function sha256File(path: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest('hex');
}

export function sha256(buf: Buffer | Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}
