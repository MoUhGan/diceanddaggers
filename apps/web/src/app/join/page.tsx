import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Join a campaign · Tabletop' };

/**
 * Invitation links land here (`/join#<code>`; the code stays in the URL fragment, which
 * is never sent to any server). Redemption is built in T1.15; until then this page
 * explains instead of showing a dead link.
 */
export default function JoinPage() {
  return (
    <main>
      <h1>Join a campaign</h1>
      <p>Joining with an invitation link arrives in the next update.</p>
      <p className="muted">
        Keep your link — it will work once joining is available, until it expires.
      </p>
      <Link href="/campaigns">Go to your campaigns</Link>
    </main>
  );
}
