'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { authClient } from '../../lib/auth-client';
import { safeNextPath } from '../../lib/safe-next';
import { Field, FormError } from '../_components/field';

export function RegisterForm() {
  const router = useRouter();
  // Where to continue after sign-up (e.g. /join from an invitation); same-origin only.
  const asked = useSearchParams().get('next');
  // A plain sign-up goes to the account page to confirm the email first (owner request
  // 2026-12-17); one that came from somewhere (an invitation) goes back there, which shows
  // the same confirm step.
  const next = asked ? safeNextPath(asked) : '/profile?welcome=1';
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get('password') ?? '');
    if (password !== String(f.get('confirm') ?? '')) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await authClient.signUp.email({
      name: String(f.get('name') ?? '').trim(),
      email: String(f.get('email') ?? '').trim(),
      password,
      callbackURL: asked ? next : '/profile', // where the confirmation link lands
    });
    setBusy(false);
    if (err) {
      setError(
        err.status === 422
          ? 'Could not create that account. If you already have one, sign in instead.'
          : 'Could not create the account. Check the details and try again.',
      );
      return;
    }
    router.push(next);
    router.refresh();
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      <Field id="name" label="Display name" autoComplete="nickname" required maxLength={80} />
      <Field id="email" label="Email" type="email" autoComplete="email" required />
      <Field
        id="password"
        label="Password"
        type="password"
        autoComplete="new-password"
        required
        minLength={10}
        maxLength={128}
        hint="At least 10 characters."
      />
      <Field
        id="confirm"
        label="Confirm password"
        type="password"
        autoComplete="new-password"
        required
        minLength={10}
        maxLength={128}
      />
      <FormError message={error} />
      <button type="submit" className="primary" disabled={busy}>
        {busy ? 'Creating account…' : 'Create account'}
      </button>
    </form>
  );
}
