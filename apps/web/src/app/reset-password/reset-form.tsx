'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { authClient } from '../../lib/auth-client';
import { Field, FormError } from '../_components/field';

export function ResetForm() {
  const params = useSearchParams();
  const token = params.get('token');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(
    params.get('error') || !token ? 'This reset link is invalid or has expired.' : null,
  );
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const newPassword = String(f.get('password') ?? '');
    if (newPassword !== String(f.get('confirm') ?? '')) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await authClient.resetPassword({ newPassword, token: token ?? '' });
    setBusy(false);
    if (err) {
      setError('This reset link is invalid or has expired. Request a new one.');
      return;
    }
    setDone(true);
  }

  if (done) {
    return (
      <p role="status" className="notice">
        Your password has been changed and your other devices were signed out.{' '}
        <Link href="/login">Sign in</Link>
      </p>
    );
  }
  return (
    <form className="form" onSubmit={onSubmit}>
      <Field
        id="password"
        label="New password"
        type="password"
        autoComplete="new-password"
        required
        minLength={10}
        maxLength={128}
        hint="At least 10 characters."
      />
      <Field
        id="confirm"
        label="Confirm new password"
        type="password"
        autoComplete="new-password"
        required
        minLength={10}
        maxLength={128}
      />
      <FormError message={error} />
      <button type="submit" className="primary" disabled={busy || !token}>
        {busy ? 'Saving…' : 'Set new password'}
      </button>
      {!token && <Link href="/forgot-password">Request a new link</Link>}
    </form>
  );
}
