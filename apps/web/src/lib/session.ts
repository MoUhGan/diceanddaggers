import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from './auth';

/**
 * Server-side session lookup for protected pages and routes (T1.02/T1.05). It always
 * validates against the database (cookie cache disabled), so a signed-out or revoked
 * session is never treated as signed in. SERVER-ONLY.
 */
export async function getServerSession() {
  return auth.api.getSession({ headers: await headers() });
}

/** Protected pages call this first; unauthenticated visitors go to /login?next=… */
export async function requireSession(currentPath: string) {
  const session = await getServerSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(currentPath)}`);
  return session;
}
