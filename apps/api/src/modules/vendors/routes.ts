import { Router } from 'express';
import { z } from 'zod';
import { pool, one, many } from '../../db.js';
import { asyncHandler, ok, parse, paginationSchema, pageMeta, idParam, Where } from '../../lib/http.js';
import { notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { requirePermission } from '../../middleware/auth.js';

export const vendorsRouter = Router();

const vendorBody = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Z0-9-]+$/, 'Uppercase letters, digits and dashes only'),
  name: z.string().trim().min(2).max(150),
  contact_person: z.string().trim().max(100).optional().nullable(),
  email: z.string().trim().email().max(150).optional().nullable().or(z.literal('')),
  phone: z.string().trim().max(30).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  tax_id: z.string().trim().max(30).optional().nullable(),
  payment_terms_days: z.coerce.number().int().min(0).max(365).default(30),
});

const OUTSTANDING_SQL = `COALESCE((SELECT SUM(i.total - i.amount_paid) FROM invoices i WHERE i.vendor_id = v.id AND i.invoice_type='PURCHASE' AND i.status <> 'CANCELLED'),0)`;

vendorsRouter.get('/', requirePermission('vendor:read', 'po:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema.extend({ status: z.enum(['ACTIVE', 'INACTIVE']).optional() }), req.query);
  const w = new Where();
  if (q.search) w.add('(v.name ILIKE ? OR v.code ILIKE ? OR v.contact_person ILIKE ?)', `%${q.search}%`, `%${q.search}%`, `%${q.search}%`);
  if (q.status) w.add('v.status = ?', q.status);
  const total = (await one(pool, `SELECT COUNT(*)::int AS n FROM vendors v ${w.sql}`, w.params)).n;
  const rows = await many(pool,
    `SELECT v.*, ${OUTSTANDING_SQL} AS outstanding,
       COALESCE((SELECT SUM(po.total) FROM purchase_orders po WHERE po.vendor_id=v.id AND po.status NOT IN ('DRAFT','REJECTED','CANCELLED')),0) AS total_purchases
     FROM vendors v ${w.sql} ORDER BY v.name LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

vendorsRouter.get('/:id', requirePermission('vendor:read', 'po:read'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const v = await one(pool, `SELECT v.*, ${OUTSTANDING_SQL} AS outstanding FROM vendors v WHERE v.id=$1`, [id]);
  if (!v) throw notFound('Vendor');
  const purchaseOrders = await many(pool, `SELECT id, po_number, status, order_date, total FROM purchase_orders WHERE vendor_id=$1 ORDER BY id DESC LIMIT 50`, [id]);
  const invoices = await many(pool, `SELECT id, invoice_number, vendor_invoice_no, status, invoice_date, due_date, total, amount_paid FROM invoices WHERE vendor_id=$1 ORDER BY id DESC LIMIT 50`, [id]);
  const stats = await one(pool, `SELECT COUNT(*)::int AS po_count, COALESCE(SUM(total),0) AS total_purchases FROM purchase_orders WHERE vendor_id=$1 AND status NOT IN ('DRAFT','REJECTED','CANCELLED')`, [id]);
  ok(res, { ...v, stats, purchaseOrders, invoices });
}));

vendorsRouter.post('/', requirePermission('vendor:write'), asyncHandler(async (req, res) => {
  const b = parse(vendorBody, req.body);
  const v = await one(pool,
    `INSERT INTO vendors (code, name, contact_person, email, phone, address, tax_id, payment_terms_days)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [b.code, b.name, b.contact_person ?? null, b.email || null, b.phone ?? null, b.address ?? null, b.tax_id ?? null, b.payment_terms_days]);
  await audit(pool, req, 'VENDOR_CREATED', 'VENDOR', v.id, { code: v.code, name: v.name });
  ok(res, v, 201);
}));

vendorsRouter.put('/:id', requirePermission('vendor:write'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(vendorBody.omit({ code: true }), req.body);
  const v = await one(pool,
    `UPDATE vendors SET name=$2, contact_person=$3, email=$4, phone=$5, address=$6, tax_id=$7, payment_terms_days=$8, updated_at=now()
     WHERE id=$1 RETURNING *`,
    [id, b.name, b.contact_person ?? null, b.email || null, b.phone ?? null, b.address ?? null, b.tax_id ?? null, b.payment_terms_days]);
  if (!v) throw notFound('Vendor');
  await audit(pool, req, 'VENDOR_UPDATED', 'VENDOR', id, { name: v.name });
  ok(res, v);
}));

vendorsRouter.patch('/:id/status', requirePermission('vendor:write'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { status } = parse(z.object({ status: z.enum(['ACTIVE', 'INACTIVE']) }), req.body);
  const v = await one(pool, `UPDATE vendors SET status=$2, updated_at=now() WHERE id=$1 RETURNING *`, [id, status]);
  if (!v) throw notFound('Vendor');
  await audit(pool, req, status === 'ACTIVE' ? 'VENDOR_ACTIVATED' : 'VENDOR_DEACTIVATED', 'VENDOR', id);
  ok(res, v);
}));
