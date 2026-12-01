import { Icon } from '../../features/ui/icon';
import type { Metadata } from 'next';
import Link from 'next/link';
import { safeNextPath } from '../../lib/safe-next';

export const metadata: Metadata = { title: 'Email verification · Dice & Daggers' };

/**
 * Where an email-verification link lands. The link verifies the address but signs no one
 * in, so this page only reports the result and points back to the right window.
 */
export default async function VerifiedPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next, error } = await searchParams;
  const target = safeNextPath(next, '/campaigns');
  if (error) {
    return (
      <main>
        <h1>That link didn’t work</h1>
        <p>
          It may have expired or already been used. Sign in and ask for a new verification email
          from your profile — or, if you already verified, just carry on.
        </p>
        <p>
          <Link href="/profile" className="button-link primary">
            Go to your profile
          </Link>
        </p>
      </main>
    );
  }
  return (
    <main data-testid="email-verified">
      <h1>
        Email verified <Icon name="check" />
      </h1>
      <p>
        Thanks! Go back to the window where you signed up — it continues by itself within a few
        seconds.
      </p>
      <p className="small muted">
        Or continue here: <Link href={`/login?next=${encodeURIComponent(target)}`}>sign in</Link>{' '}
        (if this browser is already signed in as you, <Link href={target}>carry on</Link>).
      </p>
    </main>
  );
}
