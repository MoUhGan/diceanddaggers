import type { Metadata } from 'next';
import Link from 'next/link';
import { requireSession } from '../../lib/session';
import { ResendVerification } from './account-actions';
import { ProfileSettings } from './profile-settings';
import { VerifyWatcher } from './verify-watcher';

export const metadata: Metadata = { title: 'Your account · Dice & Daggers' };
// Personal data: rendered per request, never cached or prerendered.
export const dynamic = 'force-dynamic';

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ welcome?: string }>;
}) {
  const { user } = await requireSession('/profile');
  const welcome = (await searchParams).welcome === '1';
  return (
    <main>
      <h1>Your account</h1>
      {welcome && !user.emailVerified && (
        <section
          className="card notice"
          aria-labelledby="confirm-heading"
          data-testid="confirm-step"
        >
          <h2 id="confirm-heading">One more step: confirm your email</h2>
          <p>
            We sent a link to <strong>{user.email}</strong>. Open it to confirm your address. Until
            then you cannot create a campaign, send invitations or join one.
          </p>
        </section>
      )}
      {welcome && user.emailVerified && (
        <section className="card notice" role="status">
          <p>
            Your email is confirmed. <Link href="/campaigns/new">Start a campaign</Link> or join one
            with an invitation.
          </p>
        </section>
      )}
      <section className="card" aria-labelledby="account-heading">
        <h2 id="account-heading">Account</h2>
        <p>
          <strong>Name:</strong> <span data-testid="profile-name">{user.name}</span>
        </p>
        <p>
          <strong>Email:</strong> {user.email}{' '}
          {user.emailVerified ? (
            <span data-testid="email-status" className="status-ok">
              (confirmed)
            </span>
          ) : (
            <span data-testid="email-status" className="status-fail">
              (not confirmed)
            </span>
          )}
        </p>
        {!user.emailVerified && (
          <>
            <p className="muted">
              Confirm your email before you can create a campaign, send invitations or join a
              campaign.
            </p>
            <VerifyWatcher />
            <ResendVerification email={user.email} />
          </>
        )}
      </section>
      <section className="card" aria-labelledby="table-profile-heading">
        <h2 id="table-profile-heading">Table profile</h2>
        <ProfileSettings />
      </section>
    </main>
  );
}
