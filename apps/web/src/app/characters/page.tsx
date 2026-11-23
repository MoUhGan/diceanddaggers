import type { Metadata } from 'next';
import { requireSession } from '../../lib/session';
import { MyCharacters } from './my-characters';
import { NewCharacterButtons } from './new-character-buttons';

export const metadata: Metadata = { title: 'Characters · Dice & Daggers' };
// Personal data: rendered per request, never cached or prerendered.
export const dynamic = 'force-dynamic';

export default async function CharactersPage() {
  await requireSession('/characters');
  return (
    <main className="wide">
      <div className="characters-top">
        <div>
          <h1>Your characters</h1>
          <p className="muted">Every character you play, in every campaign you’re part of.</p>
        </div>
        <NewCharacterButtons />
      </div>
      <MyCharacters />
    </main>
  );
}
