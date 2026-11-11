import { describe, expect, it } from 'vitest';
import { CONNECT_TIMEOUT_MS, JOIN_TIMEOUT_MS, RECONNECT_DELAY_MAX_MS } from './reconnect-timing';
import {
  MAX_ATTEMPTS,
  WAIT_FOR_LIVE_MS,
  sendReliably,
  type Ack,
  type Transport,
} from './reliable-command';

describe('reconnect timing', () => {
  it('a held command waits longer than the worst-case way back (hanging attempt + back-off + join)', () => {
    // Socket.IO's back-off is clamped to the maximum after jitter.
    const worst = CONNECT_TIMEOUT_MS + RECONNECT_DELAY_MAX_MS + JOIN_TIMEOUT_MS;
    expect(WAIT_FOR_LIVE_MS).toBeGreaterThan(worst + 5_000);
  });
});

/** T2.36 — one intent, one commandId; lost answers are retried with the SAME command. */

type Sent = { type: string; envelope: Record<string, unknown> };

function transport(script: (n: number, e: Sent) => Ack | 'lost', live = true) {
  const sent: Sent[] = [];
  let ids = 0;
  let waits = 0;
  const t: Transport = {
    async send(type, envelope) {
      const e = { type, envelope };
      sent.push(e);
      const r = script(sent.length, e);
      if (r === 'lost') throw new Error('timeout');
      return r;
    },
    async waitUntilLive() {
      waits += 1;
      if (!live) throw new Error('still offline');
    },
    newId: () => `id-${++ids}`,
  };
  return { t, sent, waits: () => waits };
}

const ok = (dup = false): Ack => ({
  ok: true,
  committedVersion: '7',
  resourceVersion: '3',
  wasDuplicate: dup,
});
const body = {
  campaignId: 'c',
  payload: { tokenId: 't', position: { x: 1.5, y: 1.5 } },
  expectedVersion: 2,
};

describe('sendReliably (T2.36)', () => {
  it('a normal answer: one send, envelope as the protocol expects', async () => {
    const x = transport(() => ok());
    expect(await sendReliably(x.t, 'token.move', body)).toEqual({
      ok: true,
      resourceVersion: 3,
      wasDuplicate: false,
      attempts: 1,
    });
    expect(x.sent).toEqual([
      {
        type: 'token.move',
        envelope: {
          protocolVersion: 1,
          commandId: 'id-1',
          campaignId: 'c',
          expectedVersion: '2',
          payload: body.payload,
        },
      },
    ]);
  });

  it('a lost answer is retried after re-sync with the SAME commandId and body', async () => {
    const x = transport((n) => (n === 1 ? 'lost' : ok(true)));
    const r = await sendReliably(x.t, 'token.move', body);
    expect(r).toMatchObject({ ok: true, wasDuplicate: true, attempts: 2 });
    expect(x.waits()).toBe(1);
    expect(x.sent).toHaveLength(2);
    expect(x.sent[1]).toEqual(x.sent[0]); // identical envelope, identical id
  });

  it('an explicit refusal is final — never retried', async () => {
    const x = transport(() => ({
      ok: false,
      error: { code: 'STALE_VERSION', message: 'changed', retryable: true },
    }));
    expect(await sendReliably(x.t, 'token.move', body)).toMatchObject({
      ok: false,
      code: 'STALE_VERSION',
      unknown: false,
      attempts: 1,
    });
    expect(x.sent).toHaveLength(1);
  });

  it(`gives up after ${MAX_ATTEMPTS} lost answers, reporting an UNKNOWN outcome`, async () => {
    const x = transport(() => 'lost');
    expect(await sendReliably(x.t, 'token.move', body)).toMatchObject({
      ok: false,
      unknown: true,
      attempts: MAX_ATTEMPTS,
    });
    expect(new Set(x.sent.map((s) => s.envelope.commandId))).toEqual(new Set(['id-1']));
  });

  it('if the connection never comes back, it stops and reports UNKNOWN', async () => {
    const x = transport(() => 'lost', false);
    expect(await sendReliably(x.t, 'token.move', body)).toMatchObject({
      ok: false,
      code: 'TIMEOUT',
      unknown: true,
      attempts: 1,
    });
  });

  it('two intents get two different ids', async () => {
    const x = transport(() => ok());
    await sendReliably(x.t, 'token.move', body);
    await sendReliably(x.t, 'token.move', body);
    expect(x.sent.map((s) => s.envelope.commandId)).toEqual(['id-1', 'id-2']);
  });
});
