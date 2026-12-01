// BullMQ worker: delivers queued email notifications (simulated) with retries.
import { Worker } from 'bullmq';
import { config } from './config.js';
import { pool } from './db.js';
import { logger } from './lib/logger.js';
import { QUEUE_NAME, MAX_ATTEMPTS, deliverNotification, flushOutbox, redisConnection } from './modules/integrations/notifications.js';

if (!config.redisUrl) {
  logger.error('worker_requires_redis');
  process.exit(1);
}

const worker = new Worker(QUEUE_NAME, async (job) => {
  const finalAttempt = job.attemptsMade + 1 >= MAX_ATTEMPTS;
  return deliverNotification(job.data.id, finalAttempt);
}, { connection: redisConnection(), concurrency: 5 });

worker.on('completed', (job, result) => logger.info('notification_processed', { jobId: job.id, result }));
worker.on('failed', (job, err) => logger.warn('notification_failed', { jobId: job?.id, attempts: job?.attemptsMade, error: err.message }));

// Sweep: re-enqueue anything left QUEUED (e.g. API could not reach Redis earlier)
const sweep = setInterval(() => flushOutbox().catch(() => undefined), 30_000);
flushOutbox().catch(() => undefined);
logger.info('worker_started', { queue: QUEUE_NAME });

async function shutdown(sig: string) {
  logger.info('worker_shutdown', { sig });
  clearInterval(sweep);
  await worker.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
