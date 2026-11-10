import type { LivenessResponse } from '@vtt/shared';

export const dynamic = 'force-dynamic';

/** Web liveness probe (used later by Railway health checks). */
export function GET(): Response {
  const body: LivenessResponse = { status: 'ok', service: 'web' };
  return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
}
