/**
 * An error whose status, machine code and SAFE message may be shown to the client
 * (API_CONTRACTS.md §2.3). Anything else thrown in a handler becomes a generic 400/500.
 */
export class ApiError extends Error {
  constructor(
    public readonly statusCode: 401 | 403 | 404 | 409 | 412 | 422 | 429,
    public readonly code: string,
    message: string,
    public readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
