import type { Metadata } from 'next';
import { JoinFlow } from './join-flow';

export const metadata: Metadata = { title: 'Join a campaign · Dice & Daggers' };

/**
 * Invitation links land here: `/join#<code>`. The code lives in the URL fragment, which
 * is never sent to any server; the browser-side flow handles sign-in, email confirmation
 * and the explicit "Join campaign" step (T1.15).
 */
export default function JoinPage() {
  return (
    <main>
      <h1>Join a campaign</h1>
      <JoinFlow />
    </main>
  );
}
