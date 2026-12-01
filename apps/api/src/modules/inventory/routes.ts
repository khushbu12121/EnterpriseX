import { Router } from 'express';
import { z } from 'zod';
import { pool, one, many, withTransaction } from '../../db.js';
import { asyncHandler, ok, parse, paginationSchema, pageMeta, Where } from '../../lib/http.js';
import { notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { round2 } from '../../lib/money.js';
import { assertWarehouseAccess } from '../../lib/scope.js';
import { requirePermission } from '../../middleware/auth.js';
import { postStockMovement } from './stock.js';
import { postJournal } from '../finance/posting.js';
import { ACC } from '../finance/accounts.js';

export const inventoryRouter = Router();

inventoryRouter.get('/warehouses', asyncHandler(async (_req, res) => {
  ok(res, await many(pool, 'SELECT * FROM warehouses ORDER BY code'));
}));

inventoryRouter.get('/summary', requirePermission('inventory:read'), asyncHandler(async (_req, res) => {
  const totals = await one(pool,
    `SELECT COALESCE(SUM(i.quantity * p.purchase_price),0) AS inventory_value, COALESCE(SUM(i.quantity),0)::int AS total_units,
       COUNT(DISTINCT i.product_id)::int AS stocked_products
     FROM inventory i JOIN products p ON p.id=i.product_id`);
  const low = await one(pool,
    `SELECT COUNT(*)::int AS n FROM products p LEFT JOIN (SELECT product_id, SUM(quantity) q FROM inventory GROUP BY product_id) s ON s.product_id=p.id
     WHERE p.is_active AND COALESCE(s.q,0) <= p.reorder_level`);
  const byWarehouse = await many(pool,
    `SELECT w.id, w.code, w.name, COALESCE(SUM(i.quantity),0)::int AS units, COALESCE(SUM(i.quantity*p.purchase_price),0) AS value
     FROM warehouses w LEFT JOIN inventory i ON i.warehouse_id=w.id LEFT JOIN products p ON p.id=i.product_id GROUP BY w.id ORDER BY w.code`);
  const byCategory = await many(pool,
    `SELECT c.name AS category, COALESCE(SUM(i.quantity),0)::int AS units, COALESCE(SUM(i.quantity*p.purchase_price),0) AS value
     FROM categories c JOIN products p ON p.category_id=c.id LEFT JOIN inventory i ON i.product_id=p.id GROUP BY c.name ORDER BY value DESC`);
  ok(res, { ...totals, low_stock_count: low.n, byWarehouse, byCategory });
}));

inventoryRouter.get('/stock', requirePermission('inventory:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema.extend({
    warehouseId: z.coerce.number().int().optional(), categoryId: z.coerce.number().int().optional(), lowStock: z.enum(['true', 'false']).optional(),
  }), req.query);
  const w = new Where();
  if (q.search) w.add('(p.name ILIKE ? OR p.sku ILIKE ?)', `%${q.search}%`, `%${q.search}%`);
  if (q.warehouseId) w.add('i.warehouse_id = ?', q.warehouseId);
  if (q.categoryId) w.add('p.category_id = ?', q.categoryId);
  if (q.lowStock === 'true') w.add('i.quantity <= p.reorder_level');
  const from = `FROM inventory i JOIN products p ON p.id=i.product_id JOIN warehouses wh ON wh.id=i.warehouse_id JOIN categories c ON c.id=p.category_id`;
  const total = (await one(pool, `SELECT COUNT(*)::int n ${from} ${w.sql}`, w.params)).n;
  const rows = await many(pool,
    `SELECT i.product_id, i.warehouse_id, i.quantity, i.reserved, (i.quantity - i.reserved) AS available, p.sku, p.name, p.unit, p.reorder_level,
       p.purchase_price, (i.quantity * p.purchase_price) AS value, c.name AS category_name, wh.code AS warehouse_code,
       (i.quantity <= p.reorder_level) AS is_low_stock, i.updated_at
     ${from} ${w.sql} ORDER BY p.sku, wh.code LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

inventoryRouter.get('/ledger', requirePermission('inventory:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema.extend({
    productId: z.coerce.number().int().optional(), warehouseId: z.coerce.number().int().optional(),
    type: z.enum(['OPENING', 'PURCHASE_RECEIPT', 'SALES_SHIPMENT', 'ADJUSTMENT', 'RETURN']).optional(),
    from: z.string().date().optional(), to: z.string().date().optional(),
  }), req.query);
  const w = new Where();
  if (q.search) w.add('(p.name ILIKE ? OR p.sku ILIKE ? OR m.reference_no ILIKE ?)', `%${q.search}%`, `%${q.search}%`, `%${q.search}%`);
  if (q.productId) w.add('m.product_id = ?', q.productId);
  if (q.warehouseId) w.add('m.warehouse_id = ?', q.warehouseId);
  if (q.type) w.add('m.movement_type = ?', q.type);
  if (q.from) w.add('m.created_at >= ?::date', q.from);
  if (q.to) w.add("m.created_at < (?::date + interval '1 day')", q.to);
  const from = `FROM stock_movements m JOIN products p ON p.id=m.product_id JOIN warehouses wh ON wh.id=m.warehouse_id LEFT JOIN users u ON u.id=m.created_by`;
  const total = (await one(pool, `SELECT COUNT(*)::int n ${from} ${w.sql}`, w.params)).n;
  const rows = await many(pool,
    `SELECT m.*, p.sku, p.name AS product_name, wh.code AS warehouse_code, u.full_name AS user_name
     ${from} ${w.sql} ORDER BY m.id DESC LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

const adjustmentBody = z.object({
  product_id: z.coerce.number().int().positive(),
  warehouse_id: z.coerce.number().int().positive(),
  direction: z.enum(['IN', 'OUT']),
  quantity: z.coerce.number().int().positive().max(1_000_000),
  reason: z.string().trim().min(5, 'Please give a reason (min 5 chars)').max(300),
});

/** Stock adjustment: ledger movement + valuation journal + audit, atomically. */
inventoryRouter.post('/adjustments', requirePermission('inventory:adjust'), asyncHandler(async (req, res) => {
  const b = parse(adjustmentBody, req.body);
  assertWarehouseAccess(req.user!, b.warehouse_id);
  const result = await withTransaction(async (c) => {
    const product = await one(c, 'SELECT id, sku, purchase_price FROM products WHERE id=$1', [b.product_id]);
    if (!product) throw notFound('Product');
    const wh = await one(c, 'SELECT id FROM warehouses WHERE id=$1', [b.warehouse_id]);
    if (!wh) throw notFound('Warehouse');
    const movement = await postStockMovement(c, {
      productId: b.product_id, warehouseId: b.warehouse_id, type: 'ADJUSTMENT',
      qtyIn: b.direction === 'IN' ? b.quantity : 0, qtyOut: b.direction === 'OUT' ? b.quantity : 0,
      unitCost: product.purchase_price, referenceType: 'ADJUSTMENT', reason: b.reason, userId: req.user!.id,
    });
    const value = round2(b.quantity * product.purchase_price);
    let journal = null;
    if (value > 0) {
      journal = await postJournal(c, {
        description: `Stock adjustment ${b.direction} ${b.quantity} × ${product.sku}: ${b.reason}`,
        sourceType: 'STOCK_ADJUSTMENT', sourceId: Number(movement.id), userId: req.user!.id,
        lines: b.direction === 'IN'
          ? [{ accountCode: ACC.INVENTORY, debit: value }, { accountCode: ACC.INV_ADJ, credit: value }]
          : [{ accountCode: ACC.INV_ADJ, debit: value }, { accountCode: ACC.INVENTORY, credit: value }],
      });
    }
    await audit(c, req, 'INVENTORY_ADJUSTED', 'PRODUCT', b.product_id, { warehouseId: b.warehouse_id, direction: b.direction, quantity: b.quantity, reason: b.reason, movementId: movement.id });
    return { movement, journalEntryNo: journal?.entry_no ?? null };
  });
  ok(res, result, 201);
}));
