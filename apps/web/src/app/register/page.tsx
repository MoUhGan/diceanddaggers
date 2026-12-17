import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { GameLogo } from '../_components/game-logo';
import { RegisterForm } from './register-form';

export const metadata: Metadata = { title: 'Create account · Dice & Daggers' };

export default function RegisterPage() {
  return (
    <main className="auth-page">
      <GameLogo variant="page" priority />
      <h1>Create your account</h1>
      <p className="muted">
        We will email you a link to confirm your address. You need a confirmed address to create a
        campaign, send invitations or join a campaign.
      </p>
      <Suspense>
        <RegisterForm />
      </Suspense>
      <p className="muted">
        Already have an account? <Link href="/login">Sign in</Link>
      </p>
    </main>
  );
}
