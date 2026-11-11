'use client';

import { useState } from 'react';
import { authClient } from '../../lib/auth-client';

export function ResendVerification({
  email,
  callbackURL = '/profile',
}: {
  email: string;
  callbackURL?: string;
}) {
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
            callbackURL,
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
