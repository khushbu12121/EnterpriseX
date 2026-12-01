import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { logger } from './lib/logger.js';
import { closeQueue, flushOutbox } from './modules/integrations/notifications.js';

const app = createApp();
const server = app.listen(config.port, () => {
  logger.info('api_started', { port: config.port, env: config.env });
  void flushOutbox();
});

async function shutdown(signal: string) {
  logger.info('api_shutdown', { signal });
  server.close(async () => {
    await closeQueue().catch(() => undefined);
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
