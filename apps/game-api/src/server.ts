import { buildApp } from './app.js';
import { EnvValidationError, loadEnv } from './env.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function main(): Promise<void> {
  let env;
  try {
    env = loadEnv();
  } catch (err) {
    if (err instanceof EnvValidationError) {
      console.error(`[game-api] ${err.message}. See .env.example.`);
      process.exit(1);
    }
    throw err;
  }

  let closing = false;
  const app = await buildApp({ env, isShuttingDown: () => closing });

  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'shutdown requested: refusing new work, draining in-flight requests');
    const timer = setTimeout(() => {
      app.log.error('graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();
    try {
      await app.close();
      app.log.info('shutdown complete');
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: env.host, port: env.port });
}

main().catch((err: unknown) => {
  console.error('[game-api] fatal startup error', err);
  process.exit(1);
});
