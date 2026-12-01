import { Router } from 'express';
import { z } from 'zod';
import { pool, one, many } from '../../db.js';
import { asyncHandler, ok, parse, paginationSchema, pageMeta, Where } from '../../lib/http.js';
import { requirePermission } from '../../middleware/auth.js';

export const auditRouter = Router();

auditRouter.get('/', requirePermission('audit:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema.extend({
    action: z.string().optional(), entityType: z.string().optional(), entityId: z.string().optional(), userId: z.coerce.number().int().optional(),
    from: z.string().date().optional(), to: z.string().date().optional(),
  }), req.query);
  const w = new Where();
  if (q.search) w.add('(a.action ILIKE ? OR a.entity_type ILIKE ? OR u.full_name ILIKE ? OR a.metadata::text ILIKE ?)', ...Array(4).fill(`%${q.search}%`));
  if (q.action) w.add('a.action = ?', q.action);
  if (q.entityType) w.add('a.entity_type = ?', q.entityType);
  if (q.entityId) w.add('a.entity_id = ?', q.entityId);
  if (q.userId) w.add('a.user_id = ?', q.userId);
  if (q.from) w.add('a.created_at >= ?::date', q.from);
  if (q.to) w.add("a.created_at < (?::date + interval '1 day')", q.to);
  const from = 'FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id';
  const total = (await one(pool, `SELECT COUNT(*)::int n ${from} ${w.sql}`, w.params)).n;
  const rows = await many(pool, `SELECT a.*, u.full_name AS user_name, u.role_code AS user_role ${from} ${w.sql} ORDER BY a.id DESC LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

auditRouter.get('/actions', requirePermission('audit:read'), asyncHandler(async (_req, res) => {
  ok(res, (await many(pool, 'SELECT DISTINCT action FROM audit_logs ORDER BY action')).map((r: any) => r.action));
}));
