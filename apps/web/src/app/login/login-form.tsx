'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { authClient } from '../../lib/auth-client';
import { safeNextPath } from '../../lib/safe-next';
import { Field, FormError } from '../_components/field';

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const { error: err } = await authClient.signIn.email({
      email: String(f.get('email') ?? '').trim(),
      password: String(f.get('password') ?? ''),
    });
    setBusy(false);
    if (err) {
      // Generic on purpose: never reveal whether the email or the password was wrong.
      setError(
        err.status === 429
          ? 'Too many attempts. Wait a minute and try again.'
          : 'Email or password is incorrect.',
      );
      return;
    }
    router.push(safeNextPath(params.get('next')));
    router.refresh();
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      <Field id="email" label="Email" type="email" autoComplete="email" required />
      <Field
        id="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        required
      />
      <FormError message={error} />
      <button type="submit" className="primary" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
