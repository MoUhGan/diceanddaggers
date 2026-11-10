'use client';

import { useCallback, useEffect, useState } from 'react';
import { LivenessResponse } from '@vtt/shared';
import { publicConfig } from '../lib/public-config';

type State = { kind: 'checking' } | { kind: 'ok' } | { kind: 'down' };

/** Calls the game API from the browser — proves CORS + connectivity. Never shows raw errors. */
export function ApiStatus() {
  const [state, setState] = useState<State>({ kind: 'checking' });

  const check = useCallback(async () => {
    setState({ kind: 'checking' });
    try {
      const res = await fetch(`${publicConfig.gameApiUrl}/health/live`, { cache: 'no-store' });
      const body: unknown = await res.json();
      setState(
        res.ok && LivenessResponse.safeParse(body).success ? { kind: 'ok' } : { kind: 'down' },
      );
    } catch {
      setState({ kind: 'down' });
    }
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  return (
    <section className="card" aria-live="polite">
      <h2>Game server</h2>
      {state.kind === 'checking' && <p data-testid="api-status">Checking…</p>}
      {state.kind === 'ok' && (
        <p data-testid="api-status" className="status-ok">
          Connected
        </p>
      )}
      {state.kind === 'down' && (
        <p data-testid="api-status" className="status-fail">
          Unreachable — is the game server running?
        </p>
      )}
      <button type="button" onClick={() => void check()}>
        Check again
      </button>
    </section>
  );
}
