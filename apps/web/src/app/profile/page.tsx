import type { Metadata } from 'next';
import { requireSession } from '../../lib/session';
import { ResendVerification, SignOutButton } from './account-actions';
import { ProfileSettings } from './profile-settings';

export const metadata: Metadata = { title: 'Your account · Tabletop' };
// Personal data: rendered per request, never cached or prerendered.
export const dynamic = 'force-dynamic';

export default async function ProfilePage() {
  const { user } = await requireSession('/profile');
  return (
    <main>
      <h1>Your account</h1>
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
            <p className="muted">Confirm your email before you can join a campaign.</p>
            <ResendVerification email={user.email} />
          </>
        )}
      </section>
      <section className="card" aria-labelledby="table-profile-heading">
        <h2 id="table-profile-heading">Table profile</h2>
        <ProfileSettings />
      </section>
      <p style={{ marginTop: '2rem' }}>
        <SignOutButton />
      </p>
    </main>
  );
}
