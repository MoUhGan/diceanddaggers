import type { Metadata } from 'next';
import Link from 'next/link';
import { requireSession } from '../../../lib/session';
import { ResendVerification } from '../../profile/account-actions';
import { VerifyWatcher } from '../../profile/verify-watcher';
import { NewCampaignForm } from './new-campaign-form';

export const metadata: Metadata = { title: 'New campaign · Dice & Daggers' };
export const dynamic = 'force-dynamic';

export default async function NewCampaignPage() {
  const { user } = await requireSession('/campaigns/new');
  // A confirmed email comes first (owner request 2026-12-17); the server enforces it too.
  if (!user.emailVerified) {
    return (
      <main className="new-campaign-page">
        <h1>New campaign</h1>
        <section className="card" data-testid="confirm-first">
          <h2>Confirm your email first</h2>
          <p>
            Before you start a campaign, confirm your email address so you can send and receive
            invitations. We sent a link to <strong>{user.email}</strong>.
          </p>
          <VerifyWatcher />
          <ResendVerification email={user.email} callbackURL="/campaigns/new" />
          <p className="muted">
            <Link href="/profile">Go to your account</Link>
          </p>
        </section>
      </main>
    );
  }
  return (
    <main className="new-campaign-page">
      <h1>New campaign</h1>
      <p className="muted">How do you want to start the story? You will be the Dungeon Master.</p>
      <NewCampaignForm />
    </main>
  );
}
