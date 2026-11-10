import { ApiStatus } from './api-status';

export default function HomePage() {
  return (
    <main>
      <h1>Tabletop</h1>
      <p className="muted">
        A private virtual tabletop. Accounts, campaigns and maps arrive in the next phases.
      </p>
      <ApiStatus />
    </main>
  );
}
