import { describe, expect, it } from 'vitest';
import { ErrorResponse, LivenessResponse, ReadinessResponse } from './http';

describe('HTTP contracts', () => {
  it('accepts a valid error envelope', () => {
    const ok = ErrorResponse.safeParse({
      error: { code: 'FORBIDDEN', message: 'You cannot perform this action.', details: [] },
      meta: { requestId: 'abc' },
    });
    expect(ok.success).toBe(true);
  });

  it('rejects extra fields such as a leaked stack trace', () => {
    const leaked = ErrorResponse.safeParse({
      error: { code: 'INTERNAL_ERROR', message: 'x', details: [], stack: 'at secret.ts:1' },
      meta: { requestId: 'abc' },
    });
    expect(leaked.success).toBe(false);
  });

  it('validates liveness and readiness shapes', () => {
    expect(LivenessResponse.safeParse({ status: 'ok', service: 'game-api' }).success).toBe(true);
    expect(
      ReadinessResponse.safeParse({ status: 'ready', service: 'game-api', checks: [] }).success,
    ).toBe(true);
    expect(
      ReadinessResponse.safeParse({ status: 'maybe', service: 'game-api', checks: [] }).success,
    ).toBe(false);
  });
});
