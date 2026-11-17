/** One client-safe validation detail: which request field, and our own message. */
export type ApiErrorDetail = { field: string; message: string };

/**
 * An error whose status, machine code and SAFE message may be shown to the client
 * (API_CONTRACTS.md §2.3). Anything else thrown in a handler becomes a generic 400/500.
 * `details` name only fields the CLIENT sent, never internal schema paths.
 */
export class ApiError extends Error {
  constructor(
    public readonly statusCode: 400 | 401 | 403 | 404 | 409 | 412 | 422 | 428 | 429 | 502 | 503,
    public readonly code: string,
    message: string,
    public readonly headers: Record<string, string> = {},
    public readonly details: ApiErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
