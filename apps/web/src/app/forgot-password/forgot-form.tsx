'use client';

import { useState, type FormEvent } from 'react';
import { authClient } from '../../lib/auth-client';
import { Field, FormError } from '../_components/field';

export function ForgotForm() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const { error: err } = await authClient.requestPasswordReset({
      email: String(f.get('email') ?? '').trim(),
      redirectTo: '/reset-password',
    });
    setBusy(false);
    if (err && err.status === 429) {
      setError('Too many requests. Wait a minute and try again.');
      return;
    }
    // Same message whether or not the account exists (no account probing).
    setSent(true);
  }

  if (sent) {
    return (
      <p role="status" className="notice">
        If an account uses that address, we have sent a reset link. It expires in 1 hour.
      </p>
    );
  }
  return (
    <form className="form" onSubmit={onSubmit}>
      <Field id="email" label="Email" type="email" autoComplete="email" required />
      <FormError message={error} />
      <button type="submit" className="primary" disabled={busy}>
        {busy ? 'Sending…' : 'Send reset link'}
      </button>
    </form>
  );
}
