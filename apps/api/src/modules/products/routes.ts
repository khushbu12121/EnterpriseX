import { Router } from 'express';
import express from 'express';
import { z } from 'zod';
import { pool, one, many, withTransaction } from '../../db.js';
import { asyncHandler, ok, parse, paginationSchema, pageMeta, idParam, Where } from '../../lib/http.js';
import { notFound, badRequest } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { parseCsv } from '../../lib/csv.js';
import { requirePermission } from '../../middleware/auth.js';

export const productsRouter = Router();

const productBody = z.object({
  sku: z.string().trim().min(2).max(40).regex(/^[A-Z0-9-]+$/, 'Uppercase letters, digits and dashes only'),
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(500).optional().nullable(),
  category_id: z.coerce.number().int().positive(),
  unit: z.string().trim().min(1).max(10).default('EA'),
  purchase_price: z.coerce.number().min(0).max(1e9),
  selling_price: z.coerce.number().min(0).max(1e9),
  tax_rate: z.coerce.number().min(0).max(100).default(18),
  reorder_level: z.coerce.number().int().min(0).default(0),
});

productsRouter.get('/categories', requirePermission('product:read'), asyncHandler(async (_req, res) => {
  ok(res, await many(pool, `SELECT c.*, (SELECT COUNT(*)::int FROM products p WHERE p.category_id=c.id) AS product_count FROM categories c ORDER BY name`));
}));

productsRouter.post('/categories', requirePermission('product:write'), asyncHandler(async (req, res) => {
  const { name } = parse(z.object({ name: z.string().trim().min(2).max(60) }), req.body);
  const c = await one(pool, 'INSERT INTO categories (name) VALUES ($1) RETURNING *', [name]);
  await audit(pool, req, 'CATEGORY_CREATED', 'CATEGORY', c.id, { name });
  ok(res, c, 201);
}));

productsRouter.get('/', requirePermission('product:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema.extend({ categoryId: z.coerce.number().int().optional(), lowStock: z.enum(['true', 'false']).optional() }), req.query);
  const w = new Where();
  if (q.search) w.add('(p.name ILIKE ? OR p.sku ILIKE ?)', `%${q.search}%`, `%${q.search}%`);
  if (q.categoryId) w.add('p.category_id = ?', q.categoryId);
  if (q.lowStock === 'true') w.add('COALESCE(s.qty,0) <= p.reorder_level');
  const from = `FROM products p JOIN categories c ON c.id=p.category_id
    LEFT JOIN (SELECT product_id, SUM(quantity)::int qty, SUM(reserved)::int reserved FROM inventory GROUP BY product_id) s ON s.product_id=p.id`;
  const total = (await one(pool, `SELECT COUNT(*)::int AS n ${from} ${w.sql}`, w.params)).n;
  const rows = await many(pool,
    `SELECT p.*, c.name AS category_name, COALESCE(s.qty,0) AS current_stock, COALESCE(s.reserved,0) AS reserved_stock,
       (COALESCE(s.qty,0) <= p.reorder_level) AS is_low_stock
     ${from} ${w.sql} ORDER BY p.sku LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

productsRouter.get('/:id', requirePermission('product:read'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const p = await one(pool, `SELECT p.*, c.name AS category_name FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=$1`, [id]);
  if (!p) throw notFound('Product');
  const stock = await many(pool, `SELECT i.*, w.code AS warehouse_code, w.name AS warehouse_name FROM inventory i JOIN warehouses w ON w.id=i.warehouse_id WHERE i.product_id=$1 ORDER BY w.code`, [id]);
  const movements = await many(pool,
    `SELECT m.*, w.code AS warehouse_code, u.full_name AS user_name FROM stock_movements m JOIN warehouses w ON w.id=m.warehouse_id
     LEFT JOIN users u ON u.id=m.created_by WHERE m.product_id=$1 ORDER BY m.id DESC LIMIT 50`, [id]);
  ok(res, { ...p, stock, movements });
}));

productsRouter.post('/', requirePermission('product:write'), asyncHandler(async (req, res) => {
  const b = parse(productBody, req.body);
  const p = await one(pool,
    `INSERT INTO products (sku, name, description, category_id, unit, purchase_price, selling_price, tax_rate, reorder_level)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [b.sku, b.name, b.description ?? null, b.category_id, b.unit, b.purchase_price, b.selling_price, b.tax_rate, b.reorder_level]);
  await audit(pool, req, 'PRODUCT_CREATED', 'PRODUCT', p.id, { sku: p.sku });
  ok(res, p, 201);
}));

productsRouter.put('/:id', requirePermission('product:write'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  // Stock is NOT editable here — only via stock movements/adjustments.
  const b = parse(productBody.omit({ sku: true }).extend({ is_active: z.boolean().default(true) }), req.body);
  const p = await one(pool,
    `UPDATE products SET name=$2, description=$3, category_id=$4, unit=$5, purchase_price=$6, selling_price=$7, tax_rate=$8,
       reorder_level=$9, is_active=$10, updated_at=now() WHERE id=$1 RETURNING *`,
    [id, b.name, b.description ?? null, b.category_id, b.unit, b.purchase_price, b.selling_price, b.tax_rate, b.reorder_level, b.is_active]);
  if (!p) throw notFound('Product');
  await audit(pool, req, 'PRODUCT_UPDATED', 'PRODUCT', id, { sku: p.sku });
  ok(res, p);
}));

/** CSV import (all-or-nothing). Columns: sku,name,category,unit,purchase_price,selling_price,tax_rate,reorder_level,description */
productsRouter.post('/import', requirePermission('product:write'), express.text({ type: ['text/csv', 'text/plain'], limit: '1mb' }), asyncHandler(async (req, res) => {
  const text = typeof req.body === 'string' ? req.body : req.body?.csv;
  if (!text || typeof text !== 'string') throw badRequest('Send CSV as text/csv body or JSON {"csv": "..."}');
  const rows = parseCsv(text);
  if (rows.length < 2) throw badRequest('CSV must contain a header and at least one row');
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const required = ['sku', 'name', 'category', 'purchase_price', 'selling_price'];
  const missing = required.filter((r) => !header.includes(r));
  if (missing.length) throw badRequest(`Missing columns: ${missing.join(', ')}`);
  if (rows.length > 1001) throw badRequest('Maximum 1000 rows per import');
  const errors: { row: number; message: string }[] = [];
  const parsed = rows.slice(1).map((r, i) => {
    const rec: Record<string, string> = {};
    header.forEach((h, j) => (rec[h] = (r[j] ?? '').trim()));
    const result = productBody.omit({ category_id: true }).extend({ category: z.string().min(2) }).safeParse({
      ...rec, description: rec.description || null, unit: rec.unit || 'EA',
      tax_rate: rec.tax_rate || 18, reorder_level: rec.reorder_level || 0,
    });
    if (!result.success) errors.push({ row: i + 2, message: result.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') });
    return result.success ? result.data : null;
  });
  if (errors.length) throw badRequest('CSV validation failed; nothing was imported', errors);
  const summary = await withTransaction(async (c) => {
    let created = 0, updated = 0;
    for (const p of parsed) {
      if (!p) continue;
      const cat = await one(c, `INSERT INTO categories (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [p.category]);
      const r = await one(c,
        `INSERT INTO products (sku, name, description, category_id, unit, purchase_price, selling_price, tax_rate, reorder_level)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (sku) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, category_id=EXCLUDED.category_id, unit=EXCLUDED.unit,
           purchase_price=EXCLUDED.purchase_price, selling_price=EXCLUDED.selling_price, tax_rate=EXCLUDED.tax_rate, reorder_level=EXCLUDED.reorder_level, updated_at=now()
         RETURNING (xmax = 0) AS inserted`,
        [p.sku, p.name, p.description ?? null, cat.id, p.unit, p.purchase_price, p.selling_price, p.tax_rate, p.reorder_level]);
      if (r.inserted) created++; else updated++;
    }
    await audit(c, req, 'PRODUCTS_IMPORTED', 'PRODUCT', null, { created, updated });
    return { created, updated };
  });
  ok(res, summary, 201);
}));
