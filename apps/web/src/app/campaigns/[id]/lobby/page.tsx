import { redirect } from 'next/navigation';

/** The lobby is part of the campaign home now (owner request 2026-11-18). */
export default async function LobbyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/campaigns/${encodeURIComponent(id)}`);
}
