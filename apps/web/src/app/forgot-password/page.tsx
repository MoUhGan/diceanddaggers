import type { Metadata } from 'next';
import Link from 'next/link';
import { ForgotForm } from './forgot-form';

export const metadata: Metadata = { title: 'Forgot password · Dice & Daggers' };

export default function ForgotPasswordPage() {
  return (
    <main>
      <h1>Reset your password</h1>
      <p className="muted">
        Enter your email and we will send you a link to choose a new password.
      </p>
      <ForgotForm />
      <p className="muted">
        <Link href="/login">Back to sign in</Link>
      </p>
    </main>
  );
}
