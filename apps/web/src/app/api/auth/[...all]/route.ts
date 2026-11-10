import { toNextJsHandler } from 'better-auth/next-js';
import { auth } from '../../../../lib/auth';

// Better Auth's own handlers: sign-up, sign-in, sign-out, session, (T1.03) verification
// and password reset. Never cached; runs on the Node.js runtime (PostgreSQL driver).
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const { GET, POST } = toNextJsHandler(auth);
