'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { authClient } from '../../lib/auth-client';
import { gameAccess } from '../../lib/game-access-client';

export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        gameAccess.clear(); // drop the in-memory game token immediately
        await authClient.signOut();
        router.push('/login');
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}

export function ResendVerification({ email }: { email: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  if (state === 'sent') {
    return (
      <p role="status" className="notice">
        Confirmation email sent. Check your inbox.
      </p>
    );
  }
  return (
    <>
      <button
        type="button"
        disabled={state === 'sending'}
        onClick={async () => {
          setState('sending');
          const { error } = await authClient.sendVerificationEmail({
            email,
            callbackURL: '/profile',
          });
          setState(error ? 'error' : 'sent');
        }}
      >
        Send confirmation email again
      </button>
      {state === 'error' && (
        <p role="alert" className="alert">
          Could not send the email right now. Try again in a minute.
        </p>
      )}
    </>
  );
}
