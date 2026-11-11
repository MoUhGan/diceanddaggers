import { INVITE_CODE_RE } from '@vtt/shared';

/**
 * Holds an invitation code across sign-in / sign-up / email confirmation (T1.15).
 *
 * The code arrives in the URL fragment (`/join#<code>`), which is never sent to servers.
 * It must survive leaving the page (sign in, register, confirm email — possibly in a new
 * tab), so it is kept in this origin's localStorage for at most one hour and deleted as
 * soon as it has been used or rejected. It is never put in a query string, cookie or
 * request to the web server. (A script injected into this origin could read it — but
 * such a script could read the page itself; CSP hardening is a Gate C item.)
 */

const KEY = 'vtt.pendingInvite';
const MAX_AGE_MS = 60 * 60 * 1000;

type Stored = { code: string; savedAt: number };

export function savePendingInvite(code: string, now = Date.now()): boolean {
  if (!INVITE_CODE_RE.test(code)) return false;
  try {
    localStorage.setItem(KEY, JSON.stringify({ code, savedAt: now } satisfies Stored));
    return true;
  } catch {
    return false;
  }
}

export function readPendingInvite(now = Date.now()): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Stored>;
    if (
      typeof v.code !== 'string' ||
      !INVITE_CODE_RE.test(v.code) ||
      typeof v.savedAt !== 'number'
    ) {
      clearPendingInvite();
      return null;
    }
    if (now - v.savedAt > MAX_AGE_MS || v.savedAt > now + 60_000) {
      clearPendingInvite();
      return null;
    }
    return v.code;
  } catch {
    return null;
  }
}

export function clearPendingInvite(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // storage unavailable: nothing to clear
  }
}

/** Take the code from `#<code>` and remove it from the address bar and history entry. */
export function takeCodeFromFragment(loc: Location, hist: History): string | null {
  const code = loc.hash.startsWith('#') ? decodeURIComponent(loc.hash.slice(1)) : '';
  if (!code) return null;
  hist.replaceState(hist.state, '', loc.pathname + loc.search);
  return INVITE_CODE_RE.test(code) ? code : null;
}
