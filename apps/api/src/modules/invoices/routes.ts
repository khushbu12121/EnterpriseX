import { Router } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, one, many, withTransaction } from '../../db.js';
import { asyncHandler, ok, parse, paginationSchema, pageMeta, idParam, Where } from '../../lib/http.js';
import { notFound, businessRule, invalidTransition, conflict } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { computeLine, sumTotals } from '../../lib/money.js';
import { nextNumber } from '../../lib/numbering.js';
import { requirePermission } from '../../middleware/auth.js';
import { postJournal, type JournalLineInput } from '../finance/posting.js';
import { ACC } from '../finance/accounts.js';
import { enqueueNotification, flushOutbox } from '../integrations/notifications.js';
import { assertSoTransition } from '../sales/routes.js';

export const invoicesRouter = Router();

export const DISPLAY_STATUS_SQL = `CASE WHEN i.status IN ('ISSUED','PARTIALLY_PAID') AND i.due_date < CURRENT_DATE THEN 'OVERDUE' ELSE i.status END`;
const PRICE_TOLERANCE_PCT = Number(process.env.INVOICE_PRICE_TOLERANCE_PCT ?? 0);

const addDays = (date: string, days: number) => {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const today = () => new Date().toISOString().slice(0, 10);

export async function getInvoiceDetail(db: PoolClient | typeof pool, id: number) {
  const inv = await one(db,
    `SELECT i.*, ${DISPLAY_STATUS_SQL} AS display_status, (i.total - i.amount_paid) AS outstanding,
       COALESCE(c.name, v.name) AS party_name, COALESCE(c.code, v.code) AS party_code, COALESCE(c.email, v.email) AS party_email,
       so.so_number, po.po_number, u.full_name AS created_by_name
     FROM invoices i LEFT JOIN customers c ON c.id=i.customer_id LEFT JOIN vendors v ON v.id=i.vendor_id
     LEFT JOIN sales_orders so ON so.id=i.sales_order_id LEFT JOIN purchase_orders po ON po.id=i.purchase_order_id
     JOIN users u ON u.id=i.created_by WHERE i.id=$1`, [id]);
  if (!inv) throw notFound('Invoice');
  const items = await many(db, `SELECT ii.*, p.sku, p.name AS product_name FROM invoice_items ii JOIN products p ON p.id=ii.product_id WHERE ii.invoice_id=$1 ORDER BY ii.id`, [id]);
  const payments = await many(db, `SELECT p.*, u.full_name AS created_by_name FROM payments p JOIN users u ON u.id=p.created_by WHERE p.invoice_id=$1 ORDER BY p.id`, [id]);
  const journals = await many(db,
    `SELECT je.id, je.entry_no, je.entry_date, je.description, je.source_type,
       (SELECT json_agg(json_build_object('account', a.code || ' ' || a.name, 'debit', l.debit, 'credit', l.credit) ORDER BY l.id)
        FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.entry_id=je.id) AS lines
     FROM journal_entries je WHERE (je.source_type IN ('SALES_INVOICE','PURCHASE_INVOICE') AND je.source_id=$1)
        OR (je.source_type='PAYMENT' AND je.source_id IN (SELECT id FROM payments WHERE invoice_id=$1)) ORDER BY je.id`, [id]);
  return { ...inv, items, payments, journals };
}

invoicesRouter.get('/', requirePermission('invoice:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema.extend({
    type: z.enum(['SALES', 'PURCHASE']).optional(), status: z.string().optional(), overdue: z.enum(['true', 'false']).optional(),
  }), req.query);
  const w = new Where();
  if (q.type) w.add('i.invoice_type = ?', q.type);
  if (q.search) w.add('(i.invoice_number ILIKE ? OR i.vendor_invoice_no ILIKE ? OR c.name ILIKE ? OR v.name ILIKE ?)', ...Array(4).fill(`%${q.search}%`));
  if (q.status) w.add(`(${DISPLAY_STATUS_SQL}) = ANY(?)`, q.status.split(','));
  if (q.overdue === 'true') w.add(`(${DISPLAY_STATUS_SQL}) = 'OVERDUE'`);
  const from = `FROM invoices i LEFT JOIN customers c ON c.id=i.customer_id LEFT JOIN vendors v ON v.id=i.vendor_id`;
  const total = (await one(pool, `SELECT COUNT(*)::int n ${from} ${w.sql}`, w.params)).n;
  const rows = await many(pool,
    `SELECT i.id, i.invoice_number, i.invoice_type, i.vendor_invoice_no, i.invoice_date, i.due_date, i.status, ${DISPLAY_STATUS_SQL} AS display_status,
       i.subtotal, i.tax_total, i.total, i.amount_paid, (i.total - i.amount_paid) AS outstanding, i.match_status, COALESCE(c.name, v.name) AS party_name
     ${from} ${w.sql} ORDER BY i.id DESC LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

invoicesRouter.get('/:id', requirePermission('invoice:read'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  ok(res, await getInvoiceDetail(pool, id));
}));

/** Generate a sales invoice from a fulfilled sales order (one per order). */
invoicesRouter.post('/sales', requirePermission('invoice:create_sales'), asyncHandler(async (req, res) => {
  const b = parse(z.object({ sales_order_id: z.coerce.number().int().positive(), invoice_date: z.string().date().optional() }), req.body);
  const id = await withTransaction(async (c) => {
    const so = await one(c, `SELECT so.*, c.payment_terms_days, c.email AS customer_email, c.name AS customer_name FROM sales_orders so JOIN customers c ON c.id=so.customer_id WHERE so.id=$1 FOR UPDATE OF so`, [b.sales_order_id]);
    if (!so) throw notFound('Sales order');
    const dup = await one(c, `SELECT invoice_number FROM invoices WHERE sales_order_id=$1 AND invoice_type='SALES' AND status <> 'CANCELLED'`, [so.id]);
    if (dup) throw conflict(`Sales order ${so.so_number} is already invoiced (${dup.invoice_number})`);
    if (so.status !== 'FULFILLED') throw invalidTransition('Sales order', so.status, 'INVOICED (must be FULFILLED first)');
    assertSoTransition(so.status, 'INVOICED');
    const items = await many(c, 'SELECT * FROM sales_order_items WHERE so_id=$1 ORDER BY id', [so.id]);
    const invDate = b.invoice_date ?? today();
    const number = await nextNumber(c, 'seq_inv_sales');
    const inv = await one(c,
      `INSERT INTO invoices (invoice_number, invoice_type, customer_id, sales_order_id, invoice_date, due_date, status, subtotal, tax_total, total, match_status, created_by)
       VALUES ($1,'SALES',$2,$3,$4,$5,'ISSUED',$6,$7,$8,'NOT_APPLICABLE',$9) RETURNING *`,
      [number, so.customer_id, so.id, invDate, addDays(invDate, so.payment_terms_days), so.subtotal, so.tax_total, so.total, req.user!.id]);
    for (const it of items) {
      await c.query(`INSERT INTO invoice_items (invoice_id, product_id, quantity, unit_price, tax_rate, line_subtotal, line_tax, line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [inv.id, it.product_id, it.quantity, it.unit_price, it.tax_rate, it.line_subtotal, it.line_tax, it.line_total]);
    }
    const lines: JournalLineInput[] = [{ accountCode: ACC.AR, debit: so.total }, { accountCode: ACC.SALES, credit: so.subtotal }];
    if (so.tax_total > 0) lines.push({ accountCode: ACC.OUTPUT_TAX, credit: so.tax_total });
    await postJournal(c, { date: invDate, description: `Sales invoice ${number} (${so.so_number})`, sourceType: 'SALES_INVOICE', sourceId: inv.id, userId: req.user!.id, lines });
    await c.query(`UPDATE sales_orders SET status='INVOICED', updated_at=now() WHERE id=$1`, [so.id]);
    if (so.customer_email) {
      await enqueueNotification(c, { event: 'INVOICE_ISSUED', recipient: so.customer_email, subject: `Invoice ${number}`,
        body: `Dear ${so.customer_name}, invoice ${number} for ₹${so.total} is due on ${inv.due_date}.`, dedupeKey: `invoice-issued-${inv.id}` });
    }
    await audit(c, req, 'INVOICE_CREATED', 'INVOICE', inv.id, { invoiceNumber: number, type: 'SALES', total: so.total, salesOrder: so.so_number });
    return inv.id;
  });
  void flushOutbox();
  ok(res, await getInvoiceDetail(pool, id), 201);
}));

/** Record a vendor invoice with 3-way matching (PO ↔ goods receipt ↔ invoice). */
const purchaseInvoiceBody = z.object({
  purchase_order_id: z.coerce.number().int().positive(),
  vendor_invoice_no: z.string().trim().min(2).max(50),
  invoice_date: z.string().date().optional(),
  items: z.array(z.object({
    po_item_id: z.coerce.number().int().positive(),
    quantity: z.coerce.number().int().positive(),
    unit_price: z.coerce.number().min(0),
  })).optional(),
});

invoicesRouter.post('/purchase', requirePermission('invoice:create_purchase'), asyncHandler(async (req, res) => {
  const b = parse(purchaseInvoiceBody, req.body);
  const id = await withTransaction(async (c) => {
    const po = await one(c, `SELECT po.*, v.payment_terms_days, v.name AS vendor_name FROM purchase_orders po JOIN vendors v ON v.id=po.vendor_id WHERE po.id=$1 FOR UPDATE OF po`, [b.purchase_order_id]);
    if (!po) throw notFound('Purchase order');
    if (!['PARTIALLY_RECEIVED', 'RECEIVED'].includes(po.status)) {
      throw businessRule(`Vendor invoices can only be matched to received purchase orders (current status ${po.status})`);
    }
    const dup = await one(c, `SELECT invoice_number FROM invoices WHERE vendor_id=$1 AND vendor_invoice_no=$2 AND invoice_type='PURCHASE'`, [po.vendor_id, b.vendor_invoice_no]);
    if (dup) throw conflict(`Duplicate vendor invoice: ${b.vendor_invoice_no} is already recorded as ${dup.invoice_number}`);
    const poItems = await many(c, `SELECT i.*, p.sku FROM purchase_order_items i JOIN products p ON p.id=i.product_id WHERE i.po_id=$1 ORDER BY i.id FOR UPDATE OF i`, [po.id]);
    const byId = new Map(poItems.map((i: any) => [i.id, i]));
    const requested = b.items ?? poItems.filter((i: any) => i.received_qty > i.invoiced_qty)
      .map((i: any) => ({ po_item_id: i.id, quantity: i.received_qty - i.invoiced_qty, unit_price: i.unit_price }));
    if (!requested.length) throw businessRule('Nothing to invoice: all received quantities are already invoiced');
    const mismatches: unknown[] = [];
    const lines = requested.map((r) => {
      const it: any = byId.get(r.po_item_id);
      if (!it) throw businessRule(`Line ${r.po_item_id} does not belong to ${po.po_number}`);
      const invoiceable = it.received_qty - it.invoiced_qty;
      if (r.quantity > invoiceable) mismatches.push({ sku: it.sku, issue: 'QUANTITY', invoiced: r.quantity, receivedNotInvoiced: invoiceable });
      const tol = (it.unit_price * PRICE_TOLERANCE_PCT) / 100;
      if (Math.abs(r.unit_price - it.unit_price) > tol + 1e-9) mismatches.push({ sku: it.sku, issue: 'PRICE', invoicePrice: r.unit_price, poPrice: it.unit_price });
      return { it, quantity: r.quantity, unit_price: r.unit_price, tax_rate: it.tax_rate, ...computeLine({ quantity: r.quantity, unit_price: r.unit_price, tax_rate: it.tax_rate }) };
    });
    if (mismatches.length) throw businessRule('Three-way match failed: invoice does not match PO/receipt', { mismatches });
    const t = sumTotals(lines);
    const invDate = b.invoice_date ?? today();
    const number = await nextNumber(c, 'seq_inv_purchase');
    const inv = await one(c,
      `INSERT INTO invoices (invoice_number, invoice_type, vendor_id, purchase_order_id, vendor_invoice_no, invoice_date, due_date, status, subtotal, tax_total, total, match_status, created_by)
       VALUES ($1,'PURCHASE',$2,$3,$4,$5,$6,'ISSUED',$7,$8,$9,'MATCHED',$10) RETURNING *`,
      [number, po.vendor_id, po.id, b.vendor_invoice_no, invDate, addDays(invDate, po.payment_terms_days), t.subtotal, t.tax_total, t.total, req.user!.id]);
    for (const l of lines) {
      await c.query(`INSERT INTO invoice_items (invoice_id, product_id, po_item_id, quantity, unit_price, tax_rate, line_subtotal, line_tax, line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [inv.id, l.it.product_id, l.it.id, l.quantity, l.unit_price, l.tax_rate, l.line_subtotal, l.line_tax, l.line_total]);
      await c.query('UPDATE purchase_order_items SET invoiced_qty = invoiced_qty + $2 WHERE id=$1', [l.it.id, l.quantity]);
    }
    const jl: JournalLineInput[] = [{ accountCode: ACC.GRNI, debit: t.subtotal, memo: 'Clear GRNI' }, { accountCode: ACC.AP, credit: t.total, memo: po.vendor_name }];
    if (t.tax_total > 0) jl.splice(1, 0, { accountCode: ACC.INPUT_TAX, debit: t.tax_total, memo: 'Input GST' });
    await postJournal(c, { date: invDate, description: `Vendor invoice ${b.vendor_invoice_no} (${number}) for ${po.po_number}`, sourceType: 'PURCHASE_INVOICE', sourceId: inv.id, userId: req.user!.id, lines: jl });
    await audit(c, req, 'INVOICE_CREATED', 'INVOICE', inv.id, { invoiceNumber: number, type: 'PURCHASE', vendorInvoiceNo: b.vendor_invoice_no, total: t.total, purchaseOrder: po.po_number, match: 'MATCHED' });
    return inv.id;
  });
  ok(res, await getInvoiceDetail(pool, id), 201);
}));

/** Close the PO once fully received, fully invoiced and all its invoices are paid. */
export async function maybeClosePurchaseOrder(c: PoolClient, poId: number) {
  const r = await one(c,
    `SELECT po.status,
       (SELECT COUNT(*) FROM purchase_order_items WHERE po_id=po.id AND (received_qty < quantity OR invoiced_qty < received_qty))::int AS open_lines,
       (SELECT COUNT(*) FROM invoices WHERE purchase_order_id=po.id AND status <> 'PAID')::int AS unpaid
     FROM purchase_orders po WHERE po.id=$1 FOR UPDATE`, [poId]);
  if (r && r.status === 'RECEIVED' && r.open_lines === 0 && r.unpaid === 0) {
    await c.query(`UPDATE purchase_orders SET status='CLOSED', updated_at=now() WHERE id=$1`, [poId]);
    return true;
  }
  return false;
}
