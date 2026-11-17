'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { authClient } from '../../lib/auth-client';

/**
 * Shown while the email is unconfirmed: checks every few seconds (and when the tab regains
 * focus) and refreshes the page once the address is verified — the link may have been
 * opened in another window or browser.
 */
export function VerifyWatcher() {
  const router = useRouter();
  useEffect(() => {
    let done = false;
    const check = () =>
      void authClient
        .getSession()
        .then(({ data }) => {
          if (!done && data?.user.emailVerified) {
            done = true;
            router.refresh();
          }
        })
        .catch(() => undefined);
    const timer = setInterval(check, 4000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [router]);
  return (
    <p className="small muted" role="status">
      Waiting for confirmation… this page updates by itself once you have clicked the link.
    </p>
  );
}
