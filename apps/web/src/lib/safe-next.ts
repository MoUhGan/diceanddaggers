/**
 * Only allow redirects back into this app after login (prevents open redirects such as
 * ?next=//evil.example, ?next=/\evil.example or ?next=https://evil.example).
 */
export function safeNextPath(next: string | null | undefined, fallback = '/profile'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) {
    return fallback;
  }
  // Control characters (newline, tab, …) can split or confuse URLs.
  for (const ch of next) {
    if (ch.charCodeAt(0) < 0x20) return fallback;
  }
  return next;
}
