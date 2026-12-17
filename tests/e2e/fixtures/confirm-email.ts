import type { Page } from '@playwright/test';
import { withTestDb } from './db';

/**
 * Confirm the signed-in test user's email straight in the TEST database. Creating a campaign
 * or sending invitations needs a confirmed email (owner request 2026-12-17); specs about other
 * features skip the mailbox round trip (account/join/onboarding specs cover the real link).
 */
export async function confirmEmail(page: Page): Promise<void> {
  const res = await page.request.get('/api/auth/get-session');
  const email = ((await res.json()) as { user?: { email?: string } } | null)?.user?.email;
  if (!email) throw new Error('confirmEmail: no signed-in user');
  await withTestDb((c) =>
    c.query(`UPDATE "user" SET email_verified = true WHERE email = $1`, [email]),
  );
}
