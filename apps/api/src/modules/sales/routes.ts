import { Router } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, one, many, withTransaction } from '../../db.js';
import { asyncHandler, ok, parse, paginationSchema, pageMeta, idParam, Where } from '../../lib/http.js';
import { notFound, businessRule, badRequest, invalidTransition } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { computeLine, sumTotals, toCents, fromCents } from '../../lib/money.js';
import { nextNumber } from '../../lib/numbering.js';
import { assertWarehouseAccess } from '../../lib/scope.js';
import { requirePermission } from '../../middleware/auth.js';
import { postStockMovement, reserveStock, releaseReservation } from '../inventory/stock.js';
import { postJournal } from '../finance/posting.js';
import { ACC } from '../finance/accounts.js';

export const salesOrdersRouter = Router();

export const SO_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'FULFILLED', 'CANCELLED'],
  PROCESSING: ['FULFILLED', 'CANCELLED'],
  FULFILLED: ['INVOICED'],
  INVOICED: ['CLOSED'],
  CLOSED: [],
  CANCELLED: [],
};
export function assertSoTransition(from: string, to: string) {
  if (!SO_TRANSITIONS[from]?.includes(to)) throw invalidTransition('Sales order', from, to);
}

const soBody = z.object({
  customer_id: z.coerce.number().int().positive(),
  warehouse_id: z.coerce.number().int().positive(),
  notes: z.string().max(1000).optional().nullable(),
  items: z.array(z.object({
    product_id: z.coerce.number().int().positive(),
    quantity: z.coerce.number().int().positive('Quantity must be greater than zero').max(100_000),
    unit_price: z.coerce.number().min(0).max(1e9).optional(),
  })).min(1).max(100),
});

async function buildLines(c: PoolClient, b: z.infer<typeof soBody>) {
  const ids = b.items.map((i) => i.product_id);
  if (new Set(ids).size !== ids.length) throw badRequest('Each product may appear only once per order');
  const products = await many(c,
    `SELECT p.id, p.sku, p.selling_price, p.tax_rate, p.is_active, COALESCE(i.quantity - i.reserved, 0) AS available
     FROM products p LEFT JOIN inventory i ON i.product_id=p.id AND i.warehouse_id=$2 WHERE p.id = ANY($1)`, [ids, b.warehouse_id]);
  const map = new Map(products.map((p: any) => [p.id, p]));
  const shortages: unknown[] = [];
  const lines = b.items.map((i) => {
    const p: any = map.get(i.product_id);
    if (!p) throw businessRule(`Product ${i.product_id} does not exist`);
    if (!p.is_active) throw businessRule(`Product ${p.sku} is inactive`);
    if (i.quantity > p.available) shortages.push({ sku: p.sku, requested: i.quantity, available: p.available });
    const unit_price = i.unit_price ?? p.selling_price;
    return { product_id: p.id, quantity: i.quantity, unit_price, tax_rate: p.tax_rate, ...computeLine({ quantity: i.quantity, unit_price, tax_rate: p.tax_rate }) };
  });
  if (shortages.length) throw businessRule('Insufficient stock for one or more items', { shortages });
  return lines;
}

async function insertLines(c: PoolClient, soId: number, lines: Awaited<ReturnType<typeof buildLines>>) {
  for (const l of lines) {
    await c.query(`INSERT INTO sales_order_items (so_id, product_id, quantity, unit_price, tax_rate, line_subtotal, line_tax, line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [soId, l.product_id, l.quantity, l.unit_price, l.tax_rate, l.line_subtotal, l.line_tax, l.line_total]);
  }
}

export async function getSoDetail(id: number) {
  const so = await one(pool,
    `SELECT so.*, c.name AS customer_name, c.code AS customer_code, c.email AS customer_email, w.code AS warehouse_code, u.full_name AS created_by_name
     FROM sales_orders so JOIN customers c ON c.id=so.customer_id JOIN warehouses w ON w.id=so.warehouse_id JOIN users u ON u.id=so.created_by WHERE so.id=$1`, [id]);
  if (!so) throw notFound('Sales order');
  const items = await many(pool,
    `SELECT i.*, p.sku, p.name AS product_name, p.unit, COALESCE(inv.quantity,0) AS on_hand, COALESCE(inv.reserved,0) AS reserved
     FROM sales_order_items i JOIN products p ON p.id=i.product_id
     LEFT JOIN inventory inv ON inv.product_id=i.product_id AND inv.warehouse_id=$2 WHERE i.so_id=$1 ORDER BY i.id`, [id, so.warehouse_id]);
  const invoices = await many(pool, `SELECT id, invoice_number, status, total, amount_paid, due_date FROM invoices WHERE sales_order_id=$1 ORDER BY id`, [id]);
  const movements = await many(pool, `SELECT m.id, m.movement_type, m.qty_out, m.created_at, p.sku FROM stock_movements m JOIN products p ON p.id=m.product_id WHERE m.reference_type='SALES_ORDER' AND m.reference_id=$1`, [id]);
  return { ...so, items, invoices, movements, allowedTransitions: SO_TRANSITIONS[so.status] };
}

async function lockSo(c: PoolClient, id: number) {
  const so = await one(c, 'SELECT * FROM sales_orders WHERE id=$1 FOR UPDATE', [id]);
  if (!so) throw notFound('Sales order');
  return so;
}

salesOrdersRouter.get('/', requirePermission('so:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema.extend({ status: z.string().optional(), customerId: z.coerce.number().int().optional() }), req.query);
  const w = new Where();
  if (q.search) w.add('(so.so_number ILIKE ? OR c.name ILIKE ?)', `%${q.search}%`, `%${q.search}%`);
  if (q.status) w.add('so.status = ANY(?)', q.status.split(','));
  if (q.customerId) w.add('so.customer_id = ?', q.customerId);
  const from = `FROM sales_orders so JOIN customers c ON c.id=so.customer_id JOIN warehouses w ON w.id=so.warehouse_id JOIN users u ON u.id=so.created_by`;
  const total = (await one(pool, `SELECT COUNT(*)::int n ${from} ${w.sql}`, w.params)).n;
  const rows = await many(pool,
    `SELECT so.id, so.so_number, so.status, so.order_date, so.subtotal, so.tax_total, so.total, c.name AS customer_name, w.code AS warehouse_code, u.full_name AS created_by_name
     ${from} ${w.sql} ORDER BY so.id DESC LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

salesOrdersRouter.get('/:id', requirePermission('so:read'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  ok(res, await getSoDetail(id));
}));

salesOrdersRouter.post('/', requirePermission('so:create'), asyncHandler(async (req, res) => {
  const b = parse(soBody, req.body);
  const so = await withTransaction(async (c) => {
    const cust = await one(c, 'SELECT status FROM customers WHERE id=$1', [b.customer_id]);
    if (!cust) throw businessRule('Customer does not exist');
    if (cust.status !== 'ACTIVE') throw businessRule('Customer is inactive');
    const lines = await buildLines(c, b);
    const t = sumTotals(lines);
    const soNumber = await nextNumber(c, 'seq_so');
    const so = await one(c,
      `INSERT INTO sales_orders (so_number, customer_id, warehouse_id, notes, subtotal, tax_total, total, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [soNumber, b.customer_id, b.warehouse_id, b.notes ?? null, t.subtotal, t.tax_total, t.total, req.user!.id]);
    await insertLines(c, so.id, lines);
    await audit(c, req, 'SO_CREATED', 'SALES_ORDER', so.id, { soNumber, total: t.total });
    return so;
  });
  ok(res, await getSoDetail(so.id), 201);
}));

salesOrdersRouter.put('/:id', requirePermission('so:create'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(soBody, req.body);
  await withTransaction(async (c) => {
    const so = await lockSo(c, id);
    if (so.status !== 'DRAFT') throw invalidTransition('Sales order', so.status, 'DRAFT (edit)');
    const lines = await buildLines(c, b);
    const t = sumTotals(lines);
    await c.query('DELETE FROM sales_order_items WHERE so_id=$1', [id]);
    await insertLines(c, id, lines);
    await c.query(`UPDATE sales_orders SET customer_id=$2, warehouse_id=$3, notes=$4, subtotal=$5, tax_total=$6, total=$7, updated_at=now() WHERE id=$1`,
      [id, b.customer_id, b.warehouse_id, b.notes ?? null, t.subtotal, t.tax_total, t.total]);
    await audit(c, req, 'SO_UPDATED', 'SALES_ORDER', id, { total: t.total });
  });
  ok(res, await getSoDetail(id));
}));

/** Confirm: re-validates and reserves stock atomically. */
salesOrdersRouter.post('/:id/confirm', requirePermission('so:create'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTransaction(async (c) => {
    const so = await lockSo(c, id);
    assertSoTransition(so.status, 'CONFIRMED');
    const items = await many(c, 'SELECT product_id, quantity FROM sales_order_items WHERE so_id=$1 ORDER BY product_id', [id]); // ordered => consistent lock order
    for (const it of items) await reserveStock(c, it.product_id, so.warehouse_id, it.quantity);
    await c.query(`UPDATE sales_orders SET status='CONFIRMED', confirmed_at=now(), updated_at=now() WHERE id=$1`, [id]);
    await audit(c, req, 'SO_CONFIRMED', 'SALES_ORDER', id, { reserved: items });
  });
  ok(res, await getSoDetail(id));
}));

salesOrdersRouter.post('/:id/cancel', requirePermission('so:create'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTransaction(async (c) => {
    const so = await lockSo(c, id);
    assertSoTransition(so.status, 'CANCELLED');
    if (['CONFIRMED', 'PROCESSING'].includes(so.status)) {
      const items = await many(c, 'SELECT product_id, quantity FROM sales_order_items WHERE so_id=$1 ORDER BY product_id', [id]);
      for (const it of items) await releaseReservation(c, it.product_id, so.warehouse_id, it.quantity);
    }
    await c.query(`UPDATE sales_orders SET status='CANCELLED', updated_at=now() WHERE id=$1`, [id]);
    await audit(c, req, 'SO_CANCELLED', 'SALES_ORDER', id, { previousStatus: so.status });
  });
  ok(res, await getSoDetail(id));
}));

salesOrdersRouter.post('/:id/process', requirePermission('so:fulfil'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTransaction(async (c) => {
    const so = await lockSo(c, id);
    assertWarehouseAccess(req.user!, so.warehouse_id);
    assertSoTransition(so.status, 'PROCESSING');
    await c.query(`UPDATE sales_orders SET status='PROCESSING', updated_at=now() WHERE id=$1`, [id]);
    await audit(c, req, 'SO_PROCESSING', 'SALES_ORDER', id);
  });
  ok(res, await getSoDetail(id));
}));

/** Fulfil (ship): deducts stock exactly once (row lock + state check), posts COGS journal. */
salesOrdersRouter.post('/:id/fulfil', requirePermission('so:fulfil'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTransaction(async (c) => {
    const so = await lockSo(c, id);
    assertWarehouseAccess(req.user!, so.warehouse_id);
    if (so.status === 'FULFILLED' || so.fulfilled_at) throw invalidTransition('Sales order', so.status, 'FULFILLED (already shipped)');
    assertSoTransition(so.status, 'FULFILLED');
    const items = await many(c,
      `SELECT i.*, p.sku, p.purchase_price FROM sales_order_items i JOIN products p ON p.id=i.product_id WHERE i.so_id=$1 ORDER BY i.product_id FOR UPDATE OF i`, [id]);
    let cogsCents = 0;
    for (const it of items) {
      const qty = it.quantity - it.fulfilled_qty;
      if (qty <= 0) continue;
      await postStockMovement(c, {
        productId: it.product_id, warehouseId: so.warehouse_id, type: 'SALES_SHIPMENT', qtyOut: qty, consumeReserved: qty,
        unitCost: it.purchase_price, referenceType: 'SALES_ORDER', referenceId: id, referenceNo: so.so_number, reason: 'Shipment', userId: req.user!.id,
      });
      await c.query('UPDATE sales_order_items SET fulfilled_qty = quantity WHERE id=$1', [it.id]);
      cogsCents += toCents(qty * it.purchase_price);
    }
    const cogs = fromCents(cogsCents);
    if (cogs > 0) {
      await postJournal(c, {
        description: `COGS for shipment of ${so.so_number}`, sourceType: 'SALES_SHIPMENT', sourceId: id, userId: req.user!.id,
        lines: [{ accountCode: ACC.COGS, debit: cogs }, { accountCode: ACC.INVENTORY, credit: cogs }],
      });
    }
    await c.query(`UPDATE sales_orders SET status='FULFILLED', fulfilled_at=now(), updated_at=now() WHERE id=$1`, [id]);
    await audit(c, req, 'SO_FULFILLED', 'SALES_ORDER', id, { cogs });
  });
  ok(res, await getSoDetail(id));
}));
