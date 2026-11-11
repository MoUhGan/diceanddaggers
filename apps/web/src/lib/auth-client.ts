import { createAuthClient } from 'better-auth/react';

/**
 * Browser-side Better Auth client. Same-origin only (no base URL, no secrets): it calls
 * /api/auth/* on the web app, which sets HttpOnly cookies the page itself cannot read.
 */
export const authClient = createAuthClient();
