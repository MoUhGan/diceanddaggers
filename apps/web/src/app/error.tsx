'use client';

/** Route-level error boundary: friendly message, no stack traces or internals. */
export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main>
      <h1>Something went wrong</h1>
      <p className="muted">
        The page hit an unexpected problem. Your saved game data is not affected.
      </p>
      <button type="button" onClick={() => reset()}>
        Try again
      </button>
    </main>
  );
}
