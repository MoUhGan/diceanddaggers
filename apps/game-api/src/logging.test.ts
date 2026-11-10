import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { buildApp, safeLogUrl } from './app.js';
import { loadEnv } from './env.js';
import { BASE_TEST_ENV } from './test-env.js';

// T0.31: structured JSON logs with request IDs, and no secrets in them.
function captureLogs(): {
  stream: Writable;
  lines: () => Record<string, unknown>[];
  raw: () => string;
} {
  let buf = '';
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      buf += chunk.toString();
      cb();
    },
  });
  return {
    stream,
    raw: () => buf,
    lines: () =>
      buf
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}

const env = loadEnv(BASE_TEST_ENV);

describe('request logging (T0.31)', () => {
  it('logs structured JSON with the request ID, method and path only', async () => {
    const logs = captureLogs();
    const app = await buildApp({ env, logStream: logs.stream });
    try {
      const id = '6e9c89b6-02b9-4320-a508-8fb0cad8dca5';
      await app.inject({
        method: 'GET',
        url: '/health/live?token=SECRET-QUERY-TOKEN&code=INVITE-CODE-123',
        headers: {
          'x-request-id': id,
          authorization: 'Bearer SECRET-BEARER-JWT',
          cookie: 'better-auth.session_token=SECRET-COOKIE',
        },
      });
    } finally {
      await app.close();
    }

    const incoming = logs.lines().find((l) => l.msg === 'incoming request');
    expect(incoming).toMatchObject({
      reqId: '6e9c89b6-02b9-4320-a508-8fb0cad8dca5',
      req: { method: 'GET', path: '/health/live', hasQuery: true },
    });
    for (const secret of [
      'SECRET-QUERY-TOKEN',
      'INVITE-CODE-123',
      'SECRET-BEARER-JWT',
      'SECRET-COOKIE',
    ]) {
      expect(logs.raw()).not.toContain(secret);
    }
  });

  it('redacts secret-named fields that a handler binds into a log line', async () => {
    const logs = captureLogs();
    const app = await buildApp({ env, logStream: logs.stream });
    try {
      app.log.info(
        {
          ctx: {
            password: 'pw-SECRET',
            token: 'tok-SECRET',
            inviteCode: 'inv-SECRET',
            databaseUrl: 'postgres://u:SECRET@h/db',
          },
        },
        'context',
      );
    } finally {
      await app.close();
    }
    expect(logs.raw()).not.toMatch(/SECRET/);
    expect(logs.raw()).toContain('[REDACTED]');
  });

  it('500 errors are logged server-side with the request ID but stay generic for clients', async () => {
    const logs = captureLogs();
    const app = await buildApp({ env, logStream: logs.stream });
    try {
      app.get('/boom', async () => {
        throw new Error('internal detail');
      });
      const res = await app.inject({ method: 'GET', url: '/boom' });
      expect(res.body).not.toContain('internal detail');
      const errLine = logs.lines().find((l) => l.msg === 'unhandled error');
      expect(errLine?.reqId).toBe(res.headers['x-request-id']);
    } finally {
      await app.close();
    }
  });

  it('safeLogUrl drops the query string', () => {
    expect(safeLogUrl('/a/b?x=1')).toEqual({ path: '/a/b', hasQuery: true });
    expect(safeLogUrl('/a/b')).toEqual({ path: '/a/b', hasQuery: false });
  });
});
