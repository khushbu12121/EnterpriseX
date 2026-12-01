import type { Request } from 'express';
import type { Db } from '../db.js';

const SENSITIVE = /pass(word)?|token|secret|authorization|card|cvv/i;

function scrub(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) out[k] = SENSITIVE.test(k) ? '[REDACTED]' : v;
  return out;
}

export async function audit(
  db: Db,
  req: Request | null,
  action: string,
  entityType: string,
  entityId: string | number | null,
  metadata: Record<string, unknown> = {},
  userIdOverride?: number,
) {
  await db.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, metadata, request_id, ip_address)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      userIdOverride ?? req?.user?.id ?? null,
      action,
      entityType,
      entityId === null ? null : String(entityId),
      JSON.stringify(scrub(metadata)),
      req?.requestId ?? null,
      req?.ip ?? null,
    ],
  );
}
