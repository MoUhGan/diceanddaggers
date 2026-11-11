import type { FastifyRequest } from 'fastify';
import { notFound } from '../security/campaign-access.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A UUID path parameter. A malformed id cannot name anything, so it gets the same 404
 * as an id the caller may not see (AUTH_AND_PERMISSIONS.md §7) — never a 400 that would
 * distinguish "bad id" from "not yours".
 */
export function uuidParam(req: FastifyRequest, name: string): string {
  const v = (req.params as Record<string, unknown>)[name];
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw notFound();
  return v.toLowerCase();
}
