/**
 * Unsaved work that must reach the server before the session ends (T2.06). Editors register
 * a flusher while they are open; sign-out awaits them all (bounded, so a dead network can
 * never trap someone in a signed-in session).
 */
type Flusher = () => Promise<void>;

const flushers = new Set<Flusher>();

export function registerPendingSave(flush: Flusher): () => void {
  flushers.add(flush);
  return () => flushers.delete(flush);
}

/** Flush everything; resolves after all settle or `timeoutMs`, whichever comes first. */
export async function flushPendingSaves(timeoutMs = 4_000): Promise<void> {
  if (flushers.size === 0) return;
  const all = Promise.allSettled([...flushers].map((f) => f()));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((r) => (timer = setTimeout(r, timeoutMs)));
  await Promise.race([all.then(() => undefined), limit]);
  clearTimeout(timer);
}
