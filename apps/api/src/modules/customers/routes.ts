import { Router } from 'express';
import { z } from 'zod';
import { pool, one, many } from '../../db.js';
import { asyncHandler, ok, parse, paginationSchema, pageMeta, idParam, Where } from '../../lib/http.js';
import { notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { requirePermission } from '../../middleware/auth.js';

export const customersRouter = Router();

const body = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Z0-9-]+$/),
  name: z.string().trim().min(2).max(150),
  email: z.string().trim().email().optional().nullable().or(z.literal('')),
  phone: z.string().trim().max(30).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  tax_id: z.string().trim().max(30).optional().nullable(),
  payment_terms_days: z.coerce.number().int().min(0).max(365).default(30),
});

customersRouter.get('/', requirePermission('customer:read', 'so:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema, req.query);
  const w = new Where();
  if (q.search) w.add('(c.name ILIKE ? OR c.code ILIKE ?)', `%${q.search}%`, `%${q.search}%`);
  const total = (await one(pool, `SELECT COUNT(*)::int AS n FROM customers c ${w.sql}`, w.params)).n;
  const rows = await many(pool,
    `SELECT c.*, COALESCE((SELECT SUM(i.total - i.amount_paid) FROM invoices i WHERE i.customer_id=c.id AND i.status <> 'CANCELLED'),0) AS outstanding
     FROM customers c ${w.sql} ORDER BY c.name LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

customersRouter.post('/', requirePermission('customer:write'), asyncHandler(async (req, res) => {
  const b = parse(body, req.body);
  const c = await one(pool, `INSERT INTO customers (code, name, email, phone, address, tax_id, payment_terms_days) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [b.code, b.name, b.email || null, b.phone ?? null, b.address ?? null, b.tax_id ?? null, b.payment_terms_days]);
  await audit(pool, req, 'CUSTOMER_CREATED', 'CUSTOMER', c.id, { code: c.code });
  ok(res, c, 201);
}));

customersRouter.put('/:id', requirePermission('customer:write'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(body.omit({ code: true }), req.body);
  const c = await one(pool, `UPDATE customers SET name=$2, email=$3, phone=$4, address=$5, tax_id=$6, payment_terms_days=$7 WHERE id=$1 RETURNING *`,
    [id, b.name, b.email || null, b.phone ?? null, b.address ?? null, b.tax_id ?? null, b.payment_terms_days]);
  if (!c) throw notFound('Customer');
  await audit(pool, req, 'CUSTOMER_UPDATED', 'CUSTOMER', id);
  ok(res, c);
}));
