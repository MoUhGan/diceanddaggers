import { headers } from 'next/headers';
import { auth } from './auth';

/**
 * Server-side session lookup for protected pages and routes (T1.02/T1.05). It always
 * validates against the database (cookie cache disabled), so a signed-out or revoked
 * session is never treated as signed in. SERVER-ONLY.
 */
export async function getServerSession() {
  return auth.api.getSession({ headers: await headers() });
}
