import { z } from 'zod';

/** Standard error envelope (API_CONTRACTS.md §2.2). Never carries stacks or secrets. */
export const ErrorResponse = z
  .object({
    error: z
      .object({
        code: z.string().min(1),
        message: z.string(),
        details: z.array(z.unknown()),
      })
      .strict(),
    meta: z.object({ requestId: z.string().min(1) }).strict(),
  })
  .strict();
export type ErrorResponse = z.infer<typeof ErrorResponse>;

/** Machine error codes used at the HTTP boundary (API_CONTRACTS.md §2.3). */
export const ERROR_CODES = {
  BAD_REQUEST: 'BAD_REQUEST',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PRECONDITION_FAILED: 'PRECONDITION_FAILED',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
} as const;

/** Liveness: the process is up. Never depends on the database. */
export const LivenessResponse = z.object({ status: z.literal('ok'), service: z.string() }).strict();
export type LivenessResponse = z.infer<typeof LivenessResponse>;

/** One readiness dependency check. `detail` must stay non-sensitive. */
export const ReadinessCheck = z
  .object({
    name: z.string(),
    status: z.enum(['ok', 'fail']),
    detail: z.string().optional(),
  })
  .strict();

/** Readiness: can the service serve canonical requests right now? */
export const ReadinessResponse = z
  .object({
    status: z.enum(['ready', 'not_ready']),
    service: z.string(),
    checks: z.array(ReadinessCheck),
  })
  .strict();
export type ReadinessResponse = z.infer<typeof ReadinessResponse>;
