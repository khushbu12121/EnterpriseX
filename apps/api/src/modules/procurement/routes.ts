import { Router, type Request } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, one, many, withTransaction } from '../../db.js';
import { asyncHandler, ok, parse, paginationSchema, pageMeta, idParam, Where } from '../../lib/http.js';
import { notFound, businessRule, forbidden, invalidTransition, badRequest, conflict } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { computeLine, sumTotals, round2, toCents, fromCents } from '../../lib/money.js';
import { nextNumber } from '../../lib/numbering.js';
import { assertDepartmentAccess, assertWarehouseAccess } from '../../lib/scope.js';
import { requirePermission, can } from '../../middleware/auth.js';
import { postStockMovement } from '../inventory/stock.js';
import { postJournal } from '../finance/posting.js';
import { ACC } from '../finance/accounts.js';
import { enqueueNotification, flushOutbox } from '../integrations/notifications.js';
import { sendPurchaseOrderToVendor } from '../integrations/vendorApi.js';

export const purchaseOrdersRouter = Router();
export const goodsReceiptsRouter = Router();

/** Explicit PO state machine — every transition is checked against this table. */
export const PO_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['PENDING_APPROVAL', 'CANCELLED'],
  PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'CANCELLED'],
  REJECTED: ['DRAFT'],
  APPROVED: ['ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'],
  ORDERED: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'],
  PARTIALLY_RECEIVED: ['PARTIALLY_RECEIVED', 'RECEIVED'],
  RECEIVED: ['CLOSED'],
  CLOSED: [],
  CANCELLED: [],
};
export function assertPoTransition(from: string, to: string) {
  if (!PO_TRANSITIONS[from]?.includes(to)) throw invalidTransition('Purchase order', from, to);
}

const itemSchema = z.object({
  product_id: z.coerce.number().int().positive(),
  quantity: z.coerce.number().int().positive().max(1_000_000),
  unit_price: z.coerce.number().min(0).max(1e9).optional(),
  tax_rate: z.coerce.number().min(0).max(100).optional(),
});
const poBody = z.object({
  vendor_id: z.coerce.number().int().positive(),
  warehouse_id: z.coerce.number().int().positive(),
  department_id: z.coerce.number().int().positive().optional(),
  expected_date: z.string().date().optional().nullable(),
  notes: z.string().max(1000).optional().nullable(),
  items: z.array(itemSchema).min(1, 'At least one line item is required').max(100),
});

async function buildLines(c: PoolClient, items: z.infer<typeof itemSchema>[]) {
  const ids = items.map((i) => i.product_id);
  if (new Set(ids).size !== ids.length) throw badRequest('Each product may appear only once per order');
  const products = await many(c, 'SELECT id, purchase_price, tax_rate, is_active FROM products WHERE id = ANY($1)', [ids]);
  const map = new Map(products.map((p: any) => [p.id, p]));
  return items.map((i) => {
    const p: any = map.get(i.product_id);
    if (!p) throw businessRule(`Product ${i.product_id} does not exist`);
    if (!p.is_active) throw businessRule(`Product ${i.product_id} is inactive`);
    const unit_price = i.unit_price ?? p.purchase_price;
    const tax_rate = i.tax_rate ?? p.tax_rate;
    return { product_id: i.product_id, quantity: i.quantity, unit_price, tax_rate, ...computeLine({ quantity: i.quantity, unit_price, tax_rate }) };
  });
}

async function insertItems(c: PoolClient, poId: number, lines: Awaited<ReturnType<typeof buildLines>>) {
  for (const l of lines) {
    await c.query(
      `INSERT INTO purchase_order_items (po_id, product_id, quantity, unit_price, tax_rate, line_subtotal, line_tax, line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [poId, l.product_id, l.quantity, l.unit_price, l.tax_rate, l.line_subtotal, l.line_tax, l.line_total]);
  }
}

async function lockPo(c: PoolClient, id: number) {
  const po = await one(c, 'SELECT * FROM purchase_orders WHERE id=$1 FOR UPDATE', [id]);
  if (!po) throw notFound('Purchase order');
  return po;
}

async function getPoDetail(id: number) {
  const po = await one(pool,
    `SELECT po.*, v.name AS vendor_name, v.code AS vendor_code, w.code AS warehouse_code, w.name AS warehouse_name, d.name AS department_name,
       cu.full_name AS created_by_name, au.full_name AS approved_by_name
     FROM purchase_orders po JOIN vendors v ON v.id=po.vendor_id JOIN warehouses w ON w.id=po.warehouse_id
     JOIN departments d ON d.id=po.department_id JOIN users cu ON cu.id=po.created_by LEFT JOIN users au ON au.id=po.approved_by
     WHERE po.id=$1`, [id]);
  if (!po) throw notFound('Purchase order');
  const items = await many(pool,
    `SELECT i.*, p.sku, p.name AS product_name, p.unit FROM purchase_order_items i JOIN products p ON p.id=i.product_id WHERE i.po_id=$1 ORDER BY i.id`, [id]);
  const approvals = await many(pool,
    `SELECT a.*, u.full_name AS actor_name, u.role_code AS actor_role FROM approvals a JOIN users u ON u.id=a.actor_id
     WHERE a.entity_type='PURCHASE_ORDER' AND a.entity_id=$1 ORDER BY a.id`, [id]);
  const receipts = await many(pool,
    `SELECT g.*, u.full_name AS received_by_name,
       (SELECT json_agg(json_build_object('product_id', gi.product_id, 'sku', p.sku, 'received_qty', gi.received_qty, 'damaged_qty', gi.damaged_qty, 'accepted_qty', gi.accepted_qty))
        FROM goods_receipt_items gi JOIN products p ON p.id=gi.product_id WHERE gi.receipt_id=g.id) AS items
     FROM goods_receipts g JOIN users u ON u.id=g.received_by WHERE g.po_id=$1 ORDER BY g.id`, [id]);
  const invoices = await many(pool, `SELECT id, invoice_number, vendor_invoice_no, status, total, amount_paid, due_date FROM invoices WHERE purchase_order_id=$1 ORDER BY id`, [id]);
  return { ...po, items, approvals, receipts, invoices, allowedTransitions: PO_TRANSITIONS[po.status] };
}

purchaseOrdersRouter.get('/', requirePermission('po:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema.extend({
    status: z.string().optional(), vendorId: z.coerce.number().int().optional(),
    from: z.string().date().optional(), to: z.string().date().optional(),
  }), req.query);
  const w = new Where();
  if (q.search) w.add('(po.po_number ILIKE ? OR v.name ILIKE ?)', `%${q.search}%`, `%${q.search}%`);
  if (q.status) w.add('po.status = ANY(?)', q.status.split(','));
  if (q.vendorId) w.add('po.vendor_id = ?', q.vendorId);
  if (q.from) w.add('po.order_date >= ?', q.from);
  if (q.to) w.add('po.order_date <= ?', q.to);
  const from = `FROM purchase_orders po JOIN vendors v ON v.id=po.vendor_id JOIN users u ON u.id=po.created_by JOIN warehouses w ON w.id=po.warehouse_id`;
  const total = (await one(pool, `SELECT COUNT(*)::int n ${from} ${w.sql}`, w.params)).n;
  const rows = await many(pool,
    `SELECT po.id, po.po_number, po.status, po.order_date, po.expected_date, po.subtotal, po.tax_total, po.total, po.department_id,
       v.name AS vendor_name, u.full_name AS created_by_name, w.code AS warehouse_code
     ${from} ${w.sql} ORDER BY po.id DESC LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

purchaseOrdersRouter.get('/:id', requirePermission('po:read'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  ok(res, await getPoDetail(id));
}));

purchaseOrdersRouter.post('/', requirePermission('po:create'), asyncHandler(async (req, res) => {
  const b = parse(poBody, req.body);
  const departmentId = b.department_id ?? req.user!.department_id;
  if (!departmentId) throw badRequest('department_id is required');
  const po = await withTransaction(async (c) => {
    const vendor = await one(c, 'SELECT id, status FROM vendors WHERE id=$1', [b.vendor_id]);
    if (!vendor) throw businessRule('Vendor does not exist');
    if (vendor.status !== 'ACTIVE') throw businessRule('Cannot raise a purchase order for an inactive vendor');
    const lines = await buildLines(c, b.items);
    const t = sumTotals(lines);
    const poNumber = await nextNumber(c, 'seq_po');
    const po = await one(c,
      `INSERT INTO purchase_orders (po_number, vendor_id, warehouse_id, department_id, expected_date, notes, subtotal, tax_total, total, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [poNumber, b.vendor_id, b.warehouse_id, departmentId, b.expected_date ?? null, b.notes ?? null, t.subtotal, t.tax_total, t.total, req.user!.id]);
    await insertItems(c, po.id, lines);
    await audit(c, req, 'PO_CREATED', 'PURCHASE_ORDER', po.id, { poNumber, total: t.total, vendorId: b.vendor_id });
    return po;
  });
  ok(res, await getPoDetail(po.id), 201);
}));

purchaseOrdersRouter.put('/:id', requirePermission('po:create'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(poBody, req.body);
  await withTransaction(async (c) => {
    const po = await lockPo(c, id);
    if (!['DRAFT', 'REJECTED'].includes(po.status)) throw invalidTransition('Purchase order', po.status, 'DRAFT (edit)');
    if (po.created_by !== req.user!.id && req.user!.role !== 'ADMIN') throw forbidden('Only the creator can edit this purchase order');
    const vendor = await one(c, 'SELECT status FROM vendors WHERE id=$1', [b.vendor_id]);
    if (!vendor || vendor.status !== 'ACTIVE') throw businessRule('Vendor must exist and be active');
    const lines = await buildLines(c, b.items);
    const t = sumTotals(lines);
    await c.query('DELETE FROM purchase_order_items WHERE po_id=$1', [id]);
    await insertItems(c, id, lines);
    await c.query(
      `UPDATE purchase_orders SET vendor_id=$2, warehouse_id=$3, department_id=COALESCE($4, department_id), expected_date=$5, notes=$6,
         subtotal=$7, tax_total=$8, total=$9, status='DRAFT', rejection_reason=NULL, updated_at=now() WHERE id=$1`,
      [id, b.vendor_id, b.warehouse_id, b.department_id ?? null, b.expected_date ?? null, b.notes ?? null, t.subtotal, t.tax_total, t.total]);
    await audit(c, req, 'PO_UPDATED', 'PURCHASE_ORDER', id, { total: t.total, previousStatus: po.status });
  });
  ok(res, await getPoDetail(id));
}));

purchaseOrdersRouter.post('/:id/submit', requirePermission('po:create'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTransaction(async (c) => {
    const po = await lockPo(c, id);
    assertPoTransition(po.status, 'PENDING_APPROVAL');
    await c.query(`UPDATE purchase_orders SET status='PENDING_APPROVAL', submitted_at=now(), updated_at=now() WHERE id=$1`, [id]);
    await c.query(`INSERT INTO approvals (entity_type, entity_id, action, actor_id, amount) VALUES ('PURCHASE_ORDER',$1,'SUBMITTED',$2,$3)`, [id, req.user!.id, po.total]);
    const managers = await many(c, `SELECT email FROM users WHERE role_code='DEPARTMENT_MANAGER' AND department_id=$1 AND is_active`, [po.department_id]);
    for (const m of managers) {
      await enqueueNotification(c, { event: 'PO_SUBMITTED', recipient: m.email, subject: `Approval needed: ${po.po_number}`,
        body: `Purchase order ${po.po_number} (₹${po.total}) is awaiting your approval.`, dedupeKey: `po-submitted-${id}-${m.email}-${Date.now()}` });
    }
    await audit(c, req, 'PO_SUBMITTED', 'PURCHASE_ORDER', id, { total: po.total });
  });
  void flushOutbox();
  ok(res, await getPoDetail(id));
}));

purchaseOrdersRouter.post('/:id/approve', requirePermission('po:approve'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { comment } = parse(z.object({ comment: z.string().max(500).optional() }), req.body ?? {});
  await withTransaction(async (c) => {
    const po = await lockPo(c, id);
    assertPoTransition(po.status, 'APPROVED');
    assertDepartmentAccess(req.user!, po.department_id);
    if (po.created_by === req.user!.id) throw forbidden('Segregation of duties: you cannot approve your own purchase order');
    if (toCents(po.total) > toCents(req.user!.approval_limit)) {
      throw forbidden(`PO total ₹${po.total} exceeds your approval limit of ₹${req.user!.approval_limit}`);
    }
    await c.query(`UPDATE purchase_orders SET status='APPROVED', approved_by=$2, approved_at=now(), updated_at=now() WHERE id=$1`, [id, req.user!.id]);
    await c.query(`INSERT INTO approvals (entity_type, entity_id, action, actor_id, amount, comment) VALUES ('PURCHASE_ORDER',$1,'APPROVED',$2,$3,$4)`, [id, req.user!.id, po.total, comment ?? null]);
    const creator = await one(c, 'SELECT email FROM users WHERE id=$1', [po.created_by]);
    await enqueueNotification(c, { event: 'PO_APPROVED', recipient: creator.email, subject: `${po.po_number} approved`,
      body: `Your purchase order ${po.po_number} was approved by ${req.user!.full_name}.`, dedupeKey: `po-approved-${id}` });
    await audit(c, req, 'PO_APPROVED', 'PURCHASE_ORDER', id, { total: po.total, comment });
  });
  void flushOutbox();
  ok(res, await getPoDetail(id));
}));

purchaseOrdersRouter.post('/:id/reject', requirePermission('po:approve'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { reason } = parse(z.object({ reason: z.string().trim().min(5, 'Rejection reason must be at least 5 characters').max(500) }), req.body);
  await withTransaction(async (c) => {
    const po = await lockPo(c, id);
    assertPoTransition(po.status, 'REJECTED');
    assertDepartmentAccess(req.user!, po.department_id);
    await c.query(`UPDATE purchase_orders SET status='REJECTED', rejection_reason=$2, updated_at=now() WHERE id=$1`, [id, reason]);
    await c.query(`INSERT INTO approvals (entity_type, entity_id, action, actor_id, amount, comment) VALUES ('PURCHASE_ORDER',$1,'REJECTED',$2,$3,$4)`, [id, req.user!.id, po.total, reason]);
    const creator = await one(c, 'SELECT email FROM users WHERE id=$1', [po.created_by]);
    await enqueueNotification(c, { event: 'PO_REJECTED', recipient: creator.email, subject: `${po.po_number} rejected`,
      body: `Your purchase order ${po.po_number} was rejected: ${reason}`, dedupeKey: `po-rejected-${id}-${Date.now()}` });
    await audit(c, req, 'PO_REJECTED', 'PURCHASE_ORDER', id, { reason });
  });
  void flushOutbox();
  ok(res, await getPoDetail(id));
}));

purchaseOrdersRouter.post('/:id/cancel', requirePermission('po:create', 'po:approve'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { reason } = parse(z.object({ reason: z.string().trim().min(5).max(500) }), req.body);
  await withTransaction(async (c) => {
    const po = await lockPo(c, id);
    assertPoTransition(po.status, 'CANCELLED');
    const received = await one(c, 'SELECT COALESCE(SUM(received_qty),0)::int AS n FROM purchase_order_items WHERE po_id=$1', [id]);
    if (received.n > 0) throw businessRule('Cannot cancel a purchase order that has received goods');
    await c.query(`UPDATE purchase_orders SET status='CANCELLED', notes=COALESCE(notes,'') || $2, updated_at=now() WHERE id=$1`, [id, `\n[Cancelled] ${reason}`]);
    await audit(c, req, 'PO_CANCELLED', 'PURCHASE_ORDER', id, { reason, previousStatus: po.status });
  });
  ok(res, await getPoDetail(id));
}));

/** Send approved PO to the vendor's (mock) API, then mark ORDERED. External call happens outside the DB transaction. */
purchaseOrdersRouter.post('/:id/send', requirePermission('po:send'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const po = await one(pool, `SELECT po.*, v.code AS vendor_code FROM purchase_orders po JOIN vendors v ON v.id=po.vendor_id WHERE po.id=$1`, [id]);
  if (!po) throw notFound('Purchase order');
  if (po.status === 'ORDERED' && po.vendor_ack_ref) return ok(res, await getPoDetail(id)); // idempotent replay
  assertPoTransition(po.status, 'ORDERED');
  const items = await many(pool, `SELECT p.sku, i.quantity, i.unit_price FROM purchase_order_items i JOIN products p ON p.id=i.product_id WHERE i.po_id=$1`, [id]);
  const ack = await sendPurchaseOrderToVendor({ id, po_number: po.po_number, vendor_code: po.vendor_code, total: po.total, items });
  await withTransaction(async (c) => {
    const r = await c.query(`UPDATE purchase_orders SET status='ORDERED', vendor_ack_ref=$2, updated_at=now() WHERE id=$1 AND status='APPROVED'`, [id, ack.ackRef]);
    if (r.rowCount) await audit(c, req, 'PO_SENT_TO_VENDOR', 'PURCHASE_ORDER', id, { ackRef: ack.ackRef, attempts: ack.attempts });
  });
  ok(res, await getPoDetail(id));
}));

/* ───────────────────────── Goods receipt ───────────────────────── */

const receiptBody = z.object({
  items: z.array(z.object({
    po_item_id: z.coerce.number().int().positive(),
    received_qty: z.coerce.number().int().min(0).max(1_000_000),
    damaged_qty: z.coerce.number().int().min(0).default(0),
  })).min(1),
  notes: z.string().max(500).optional(),
});

export const RECEIVABLE_PO_STATUSES = ['APPROVED', 'ORDERED', 'PARTIALLY_RECEIVED'];

/** Goods receipt workflow (shared by the API route and the Incident Lab). */
export async function createGoodsReceipt(req: Request, id: number, key: string, b: z.infer<typeof receiptBody>): Promise<{ status: number; body: any }> {
  const existing = await one(pool, 'SELECT * FROM goods_receipts WHERE idempotency_key=$1', [key]);
  if (existing) {
    if (existing.po_id !== id) throw conflict('Idempotency-Key already used for a different purchase order');
    return { status: 200, body: { receipt: existing, replayed: true, purchaseOrder: await getPoDetail(id) } };
  }

  try {
    const receipt = await withTransaction(async (c) => {
      const po = await lockPo(c, id);
      assertWarehouseAccess(req.user!, po.warehouse_id);
      // Re-check under the PO lock: a concurrent request with the same key may have just committed.
      const raced = await one(c, 'SELECT * FROM goods_receipts WHERE idempotency_key=$1', [key]);
      if (raced) return { ...raced, replayed: true };
      if (!RECEIVABLE_PO_STATUSES.includes(po.status)) {
        throw businessRule(`Goods cannot be received against a purchase order in status ${po.status}`, { status: po.status });
      }
      const poItems = await many(c, `SELECT i.*, p.sku FROM purchase_order_items i JOIN products p ON p.id=i.product_id WHERE i.po_id=$1 ORDER BY i.id FOR UPDATE OF i`, [id]);
      const byId = new Map(poItems.map((i: any) => [i.id, i]));
      const seen = new Set<number>();
      let totalReceived = 0;
      for (const line of b.items) {
        const it: any = byId.get(line.po_item_id);
        if (!it) throw businessRule(`Line ${line.po_item_id} does not belong to purchase order ${po.po_number}`);
        if (seen.has(line.po_item_id)) throw badRequest('Duplicate line in receipt');
        seen.add(line.po_item_id);
        if (line.damaged_qty > line.received_qty) throw businessRule(`Damaged quantity cannot exceed received quantity for ${it.sku}`);
        const accepted = line.received_qty - line.damaged_qty;
        const remaining = it.quantity - it.received_qty;
        if (accepted > remaining) {
          throw businessRule(`Over-receipt for ${it.sku}: ordered ${it.quantity}, already received ${it.received_qty}, attempting ${accepted}`,
            { sku: it.sku, ordered: it.quantity, alreadyReceived: it.received_qty, attempted: accepted });
        }
        totalReceived += line.received_qty;
      }
      if (totalReceived === 0) throw businessRule('Receipt must contain at least one received unit');

      const grnNumber = await nextNumber(c, 'seq_grn');
      const grn = await one(c,
        `INSERT INTO goods_receipts (grn_number, po_id, warehouse_id, received_by, idempotency_key, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [grnNumber, id, po.warehouse_id, req.user!.id, key, b.notes ?? null]);
      let valueCents = 0;
      for (const line of b.items) {
        const it: any = byId.get(line.po_item_id);
        const accepted = line.received_qty - line.damaged_qty;
        if (line.received_qty === 0) continue;
        await c.query(`INSERT INTO goods_receipt_items (receipt_id, po_item_id, product_id, received_qty, damaged_qty, unit_cost) VALUES ($1,$2,$3,$4,$5,$6)`,
          [grn.id, it.id, it.product_id, line.received_qty, line.damaged_qty, it.unit_price]);
        await c.query(`UPDATE purchase_order_items SET received_qty = received_qty + $2, damaged_qty = damaged_qty + $3 WHERE id=$1`, [it.id, accepted, line.damaged_qty]);
        if (accepted > 0) {
          await postStockMovement(c, {
            productId: it.product_id, warehouseId: po.warehouse_id, type: 'PURCHASE_RECEIPT', qtyIn: accepted, unitCost: it.unit_price,
            referenceType: 'GOODS_RECEIPT', referenceId: grn.id, referenceNo: grnNumber, reason: `Receipt against ${po.po_number}`, userId: req.user!.id,
          });
          valueCents += toCents(accepted * it.unit_price);
        }
      }
      const value = fromCents(valueCents);
      await c.query('UPDATE goods_receipts SET total_value=$2 WHERE id=$1', [grn.id, value]);
      if (value > 0) {
        await postJournal(c, {
          description: `Goods receipt ${grnNumber} for ${po.po_number}`, sourceType: 'GOODS_RECEIPT', sourceId: grn.id, userId: req.user!.id,
          lines: [{ accountCode: ACC.INVENTORY, debit: value, memo: 'Stock received' }, { accountCode: ACC.GRNI, credit: value, memo: 'Goods received not invoiced' }],
        });
      }
      const pending = await one(c, 'SELECT COUNT(*)::int AS n FROM purchase_order_items WHERE po_id=$1 AND received_qty < quantity', [id]);
      const newStatus = pending.n === 0 ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
      assertPoTransition(po.status, newStatus);
      await c.query('UPDATE purchase_orders SET status=$2, updated_at=now() WHERE id=$1', [id, newStatus]);
      await audit(c, req, 'GOODS_RECEIVED', 'PURCHASE_ORDER', id, { grnNumber, value, newStatus, lines: b.items.length });
      return { ...grn, total_value: round2(value), po_status: newStatus };
    });
    if ((receipt as any).replayed) {
      const { replayed: _r, ...rest } = receipt as any;
      return { status: 200, body: { receipt: rest, replayed: true, purchaseOrder: await getPoDetail(id) } };
    }
    return { status: 201, body: { receipt, replayed: false, purchaseOrder: await getPoDetail(id) } };
  } catch (e: any) {
    // Concurrent duplicate submission with the same key: return the committed receipt instead of double-posting
    if (e?.code === '23505' && e?.constraint === 'goods_receipts_idempotency_key_key') {
      const r = await one(pool, 'SELECT * FROM goods_receipts WHERE idempotency_key=$1', [key]);
      return { status: 200, body: { receipt: r, replayed: true, purchaseOrder: await getPoDetail(id) } };
    }
    throw e;
  }
}

purchaseOrdersRouter.post('/:id/receipts', requirePermission('grn:create'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const key = req.header('idempotency-key');
  if (!key || key.length < 8 || key.length > 100) throw badRequest('Idempotency-Key header (8-100 chars) is required for goods receipts');
  const b = parse(receiptBody, req.body);
  const r = await createGoodsReceipt(req, id, key, b);
  ok(res, r.body, r.status);
}));

goodsReceiptsRouter.get('/', requirePermission('po:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema, req.query);
  const w = new Where();
  if (q.search) w.add('(g.grn_number ILIKE ? OR po.po_number ILIKE ? OR v.name ILIKE ?)', `%${q.search}%`, `%${q.search}%`, `%${q.search}%`);
  const from = `FROM goods_receipts g JOIN purchase_orders po ON po.id=g.po_id JOIN vendors v ON v.id=po.vendor_id JOIN users u ON u.id=g.received_by JOIN warehouses wh ON wh.id=g.warehouse_id`;
  const total = (await one(pool, `SELECT COUNT(*)::int n ${from} ${w.sql}`, w.params)).n;
  const rows = await many(pool,
    `SELECT g.*, po.po_number, v.name AS vendor_name, u.full_name AS received_by_name, wh.code AS warehouse_code,
       (SELECT COALESCE(SUM(received_qty),0)::int FROM goods_receipt_items WHERE receipt_id=g.id) AS units_received,
       (SELECT COALESCE(SUM(damaged_qty),0)::int FROM goods_receipt_items WHERE receipt_id=g.id) AS units_damaged
     ${from} ${w.sql} ORDER BY g.id DESC LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

export async function approvalsQueue(userDept: number | null, isAdmin: boolean) {
  return many(pool,
    `SELECT po.id, po.po_number, po.total, po.submitted_at, po.department_id, d.name AS department_name, v.name AS vendor_name, u.full_name AS requested_by
     FROM purchase_orders po JOIN vendors v ON v.id=po.vendor_id JOIN users u ON u.id=po.created_by JOIN departments d ON d.id=po.department_id
     WHERE po.status='PENDING_APPROVAL' ${isAdmin ? '' : 'AND po.department_id = $1'} ORDER BY po.submitted_at`, isAdmin ? [] : [userDept]);
}

export const approvalsRouter = Router();
approvalsRouter.get('/pending', requirePermission('po:approve', 'po:read'), asyncHandler(async (req, res) => {
  const u = req.user!;
  const rows = await approvalsQueue(u.department_id, u.role === 'ADMIN' || !can(u, 'po:approve'));
  ok(res, rows.map((r: any) => ({ ...r, within_my_limit: toCents(r.total) <= toCents(u.approval_limit) })));
}));
approvalsRouter.get('/history', requirePermission('po:approve', 'po:read', 'audit:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema, req.query);
  const total = (await one(pool, 'SELECT COUNT(*)::int n FROM approvals')).n;
  const rows = await many(pool,
    `SELECT a.*, u.full_name AS actor_name, u.role_code AS actor_role, po.po_number FROM approvals a JOIN users u ON u.id=a.actor_id
     JOIN purchase_orders po ON po.id=a.entity_id ORDER BY a.id DESC LIMIT $1 OFFSET $2`, [q.pageSize, (q.page - 1) * q.pageSize]);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));
