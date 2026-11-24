'use client';

import { useCallback, useEffect, useState } from 'react';
import { LivenessResponse } from '@vtt/shared';
import { publicConfig } from '../lib/public-config';

type State = { kind: 'checking' } | { kind: 'ok' } | { kind: 'down' };

/** A one-line status for the home page footer. Calls the game API from the browser — proves CORS + connectivity. Never shows raw errors. */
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
    <span className="server-status-item" aria-live="polite">
      Game server: {state.kind === 'checking' && <span data-testid="api-status">Checking…</span>}
      {state.kind === 'ok' && (
        <span data-testid="api-status" className="status-ok">
          Connected
        </span>
      )}
      {state.kind === 'down' && (
        <span data-testid="api-status" className="status-fail">
          Unreachable — is the game server running?
        </span>
      )}{' '}
      {state.kind === 'down' && (
        <button type="button" className="link-button" onClick={() => void check()}>
          Check again
        </button>
      )}
    </span>
  );
}
