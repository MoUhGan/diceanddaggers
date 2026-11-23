import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { GameLogo } from '../_components/game-logo';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in · Dice & Daggers' };

export default function LoginPage() {
  return (
    <main className="auth-page">
      <GameLogo variant="page" priority />
      <h1>Sign in</h1>
      <Suspense>
        <LoginForm />
      </Suspense>
      <p className="muted">
        <Link href="/forgot-password">Forgot your password?</Link> ·{' '}
        <Link href="/register">Create an account</Link>
      </p>
    </main>
  );
}
