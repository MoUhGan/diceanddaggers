'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { authClient } from '../../lib/auth-client';
import { gameAccess } from '../../lib/game-access-client';
import { clearPendingInvite } from '../../lib/pending-invite';
import { flushPendingSaves } from '../../lib/pending-saves';

/** Ends the Better Auth session and drops all in-memory game state (UI_UX_SPEC §5.1). */
export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await flushPendingSaves(); // unsaved edits reach the server while still signed in
        gameAccess.clear(); // drop the in-memory game token immediately
        clearPendingInvite(); // a shared device must not keep someone else’s invitation
        await authClient.signOut();
        router.push('/login');
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}
