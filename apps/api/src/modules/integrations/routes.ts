import { Router } from 'express';
import multer from 'multer';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { pool, one, many } from '../../db.js';
import { config } from '../../config.js';
import { asyncHandler, ok, parse, paginationSchema, pageMeta, idParam, Where } from '../../lib/http.js';
import { badRequest, notFound, businessRule } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { requirePermission } from '../../middleware/auth.js';
import { flushOutbox } from './notifications.js';

export const integrationsRouter = Router();

/* Email outbox */
integrationsRouter.get('/notifications', requirePermission('integration:manage'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema.extend({ status: z.enum(['QUEUED', 'SENT', 'FAILED']).optional() }), req.query);
  const w = new Where();
  if (q.status) w.add('status = ?', q.status);
  if (q.search) w.add('(recipient ILIKE ? OR subject ILIKE ?)', `%${q.search}%`, `%${q.search}%`);
  const total = (await one(pool, `SELECT COUNT(*)::int n FROM notifications ${w.sql}`, w.params)).n;
  const rows = await many(pool, `SELECT * FROM notifications ${w.sql} ORDER BY id DESC LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  const counts = await many(pool, 'SELECT status, COUNT(*)::int AS n FROM notifications GROUP BY status');
  ok(res, rows, 200, { ...pageMeta(q.page, q.pageSize, total), counts });
}));

/** Controlled recovery path for failed jobs */
integrationsRouter.post('/notifications/:id/retry', requirePermission('integration:manage'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { recipient } = parse(z.object({ recipient: z.string().email().optional() }), req.body ?? {});
  const n = await one(pool, `UPDATE notifications SET status='QUEUED', recipient=COALESCE($2, recipient), last_error=NULL WHERE id=$1 AND status='FAILED' RETURNING *`, [id, recipient ?? null]);
  if (!n) throw businessRule('Only FAILED notifications can be retried');
  await audit(pool, req, 'NOTIFICATION_RETRIED', 'NOTIFICATION', id, { recipientChanged: !!recipient });
  void flushOutbox();
  ok(res, n);
}));

integrationsRouter.get('/logs', requirePermission('integration:manage'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema, req.query);
  const total = (await one(pool, 'SELECT COUNT(*)::int n FROM integration_logs')).n;
  ok(res, await many(pool, 'SELECT * FROM integration_logs ORDER BY id DESC LIMIT $1 OFFSET $2', [q.pageSize, (q.page - 1) * q.pageSize]), 200, pageMeta(q.page, q.pageSize, total));
}));

/* Document storage (local filesystem adapter standing in for object storage) */
const ALLOWED = new Set(['application/pdf', 'image/png', 'image/jpeg', 'text/csv', 'text/plain']);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const ENTITY_TYPES = ['INVOICE', 'PURCHASE_ORDER', 'GOODS_RECEIPT', 'VENDOR'] as const;

integrationsRouter.post('/documents', requirePermission('invoice:read', 'po:read'), upload.single('file'), asyncHandler(async (req, res) => {
  const b = parse(z.object({ entity_type: z.enum(ENTITY_TYPES), entity_id: z.coerce.number().int().positive() }), req.body);
  const f = req.file;
  if (!f) throw badRequest('file is required (multipart/form-data)');
  if (!ALLOWED.has(f.mimetype)) throw badRequest(`Unsupported file type ${f.mimetype}`);
  const sha = createHash('sha256').update(f.buffer).digest('hex');
  const dup = await one(pool, 'SELECT * FROM documents WHERE entity_type=$1 AND entity_id=$2 AND sha256=$3', [b.entity_type, b.entity_id, sha]);
  if (dup) return ok(res, { ...dup, duplicate: true });
  const key = `${b.entity_type.toLowerCase()}/${b.entity_id}/${randomUUID()}`;
  const dir = resolve(config.storageDir, 'documents');
  await mkdir(join(dir, b.entity_type.toLowerCase(), String(b.entity_id)), { recursive: true });
  await writeFile(join(dir, key), f.buffer);
  const safeName = f.originalname.replace(/[^\w.\- ]/g, '_').slice(0, 120);
  const doc = await one(pool,
    `INSERT INTO documents (entity_type, entity_id, file_name, mime_type, size_bytes, sha256, storage_key, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [b.entity_type, b.entity_id, safeName, f.mimetype, f.size, sha, key, req.user!.id]);
  await audit(pool, req, 'DOCUMENT_UPLOADED', b.entity_type, b.entity_id, { fileName: safeName, size: f.size });
  ok(res, doc, 201);
}));

integrationsRouter.get('/documents', requirePermission('invoice:read', 'po:read'), asyncHandler(async (req, res) => {
  const q = parse(z.object({ entityType: z.enum(ENTITY_TYPES), entityId: z.coerce.number().int().positive() }), req.query);
  ok(res, await many(pool, `SELECT d.*, u.full_name AS uploaded_by_name FROM documents d JOIN users u ON u.id=d.uploaded_by WHERE entity_type=$1 AND entity_id=$2 ORDER BY id DESC`, [q.entityType, q.entityId]));
}));

integrationsRouter.get('/documents/:id/download', requirePermission('invoice:read', 'po:read'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const d = await one(pool, 'SELECT * FROM documents WHERE id=$1', [id]);
  if (!d) throw notFound('Document');
  const buf = await readFile(join(resolve(config.storageDir, 'documents'), d.storage_key));
  res.setHeader('content-type', d.mime_type);
  res.setHeader('content-disposition', `attachment; filename="${d.file_name}"`);
  res.send(buf);
}));
