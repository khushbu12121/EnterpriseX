import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Queue } from 'bullmq';
import type { Db } from '../../db.js';
import { pool, one, many } from '../../db.js';
import { config } from '../../config.js';
import { logger } from '../../lib/logger.js';

export const QUEUE_NAME = 'email-notifications';
export const MAX_ATTEMPTS = 3;

let queue: Queue | null = null;
export function redisConnection() {
  const u = new URL(config.redisUrl);
  return { host: u.hostname, port: Number(u.port || 6379), password: u.password || undefined, maxRetriesPerRequest: null as null };
}
function getQueue() {
  if (!config.redisUrl) return null;
  if (!queue) queue = new Queue(QUEUE_NAME, { connection: redisConnection() });
  return queue;
}

/** Transactional outbox: insert inside the business transaction; delivery happens after commit. */
export async function enqueueNotification(db: Db, n: { event: string; recipient: string; subject: string; body: string; dedupeKey: string }) {
  await db.query(
    `INSERT INTO notifications (event_type, recipient, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [n.event, n.recipient, n.subject, n.body, n.dedupeKey]);
}

/** Push queued notifications to the worker (BullMQ) or deliver inline when Redis is not configured. */
export async function flushOutbox() {
  if (config.isTest) return; // tests assert outbox rows; delivery tested separately
  try {
    const rows = await many<{ id: number; attempts: number }>(pool, `SELECT id, attempts FROM notifications WHERE status='QUEUED' ORDER BY id LIMIT 100`);
    const q = getQueue();
    for (const r of rows) {
      if (q) {
        await q.add('send', { id: r.id }, { jobId: `notif-${r.id}-${r.attempts}`, attempts: MAX_ATTEMPTS, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: 1000, removeOnFail: 1000 });
      } else {
        await deliverNotification(r.id).catch(() => undefined);
      }
    }
  } catch (e: any) {
    logger.warn('outbox_flush_failed', { message: e?.message }); // rows stay QUEUED and are swept later
  }
}

/** Simulated SMTP delivery: writes to a local log file. Idempotent per notification id. */
export async function deliverNotification(id: number, finalAttempt = true) {
  const n = await one(pool, `UPDATE notifications SET attempts = attempts + 1 WHERE id=$1 AND status <> 'SENT' RETURNING *`, [id]);
  if (!n) return 'ALREADY_SENT';
  try {
    if (n.recipient.endsWith('@bounce.example')) throw new Error('Simulated SMTP 550: mailbox unavailable');
    await mkdir(dirname(config.emailLogFile), { recursive: true });
    await appendFile(config.emailLogFile, JSON.stringify({ at: new Date().toISOString(), to: n.recipient, subject: n.subject, body: n.body }) + '\n');
    await pool.query(`UPDATE notifications SET status='SENT', sent_at=now(), last_error=NULL WHERE id=$1`, [id]);
    return 'SENT';
  } catch (e: any) {
    const failed = finalAttempt || n.attempts >= MAX_ATTEMPTS;
    await pool.query(`UPDATE notifications SET status=$2, last_error=$3 WHERE id=$1`, [id, failed ? 'FAILED' : 'QUEUED', e.message]);
    throw e;
  }
}

export async function closeQueue() { await queue?.close(); queue = null; }
