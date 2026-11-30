import 'dotenv/config';
import { buildHarnessServer } from './app.js';
import { loadConfigFromEnv } from './config.js';

async function main(): Promise<void> {
  const config = loadConfigFromEnv();
  const app = await buildHarnessServer({ config });

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.fastify.listen({
    host: config.server.host,
    port: config.server.port,
  });

  console.log(
    `[agent-harness] listening on http://${config.server.host}:${config.server.port} (authDisabled=${app.authService.isAuthDisabled})`
  );
}

main().catch((err) => {
  console.error('[agent-harness] failed to start:', err instanceof Error ? err.message : err);
  process.exit(1);
});
