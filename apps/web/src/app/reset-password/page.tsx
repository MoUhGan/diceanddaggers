import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ResetForm } from './reset-form';

export const metadata: Metadata = {
  title: 'Choose a new password · Dice & Daggers',
  // The URL carries a one-time token: never leak it through the Referer header.
  referrer: 'no-referrer',
};

export default function ResetPasswordPage() {
  return (
    <main>
      <h1>Choose a new password</h1>
      <Suspense>
        <ResetForm />
      </Suspense>
    </main>
  );
}
