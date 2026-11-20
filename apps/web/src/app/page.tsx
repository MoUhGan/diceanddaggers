import { ApiStatus } from './api-status';
import { RealtimeStatus } from './realtime-status';

export default function HomePage() {
  return (
    <main>
      <h1>Dice &amp; Daggers</h1>
      <p className="muted">
        A private virtual tabletop. Accounts, campaigns and maps arrive in the next phases.
      </p>
      <ApiStatus />
      <RealtimeStatus />
    </main>
  );
}
