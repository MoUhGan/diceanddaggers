import type { Metadata } from 'next';
import Link from 'next/link';
import { requireSession } from '../../../lib/session';
import { NewCampaignForm } from './new-campaign-form';

export const metadata: Metadata = { title: 'New campaign · Dice & Daggers' };
export const dynamic = 'force-dynamic';

export default async function NewCampaignPage() {
  await requireSession('/campaigns/new');
  return (
    <main className="new-campaign-page">
      <nav aria-label="Breadcrumb" className="breadcrumbs">
        <Link href="/campaigns">Campaigns</Link> / <span aria-current="page">New campaign</span>
      </nav>
      <h1>New campaign</h1>
      <p className="muted">How do you want to start the story? You will be the Dungeon Master.</p>
      <NewCampaignForm />
    </main>
  );
}
