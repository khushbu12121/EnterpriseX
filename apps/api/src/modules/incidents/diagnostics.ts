import type { Db } from '../../db.js';
import { many } from '../../db.js';

/** Cross-module integrity checks — each returns offending rows (empty = healthy). */
export const diagnostics = {
  unbalancedJournals: (db: Db) => many(db,
    `SELECT je.id, je.entry_no, je.description, SUM(l.debit) AS debit, SUM(l.credit) AS credit, SUM(l.debit) - SUM(l.credit) AS difference
     FROM journal_entries je JOIN journal_lines l ON l.entry_id=je.id GROUP BY je.id HAVING SUM(l.debit) <> SUM(l.credit) ORDER BY je.id`),
  stockLedgerMismatch: (db: Db) => many(db,
    `SELECT i.product_id, p.sku, i.warehouse_id, w.code AS warehouse_code, i.quantity AS inventory_qty,
       COALESCE(SUM(m.qty_in - m.qty_out),0)::int AS ledger_qty, i.quantity - COALESCE(SUM(m.qty_in - m.qty_out),0)::int AS difference
     FROM inventory i JOIN products p ON p.id=i.product_id JOIN warehouses w ON w.id=i.warehouse_id
     LEFT JOIN stock_movements m ON m.product_id=i.product_id AND m.warehouse_id=i.warehouse_id
     GROUP BY i.product_id, p.sku, i.warehouse_id, w.code, i.quantity HAVING i.quantity <> COALESCE(SUM(m.qty_in - m.qty_out),0) ORDER BY p.sku`),
  poReceiptMismatch: (db: Db) => many(db,
    `SELECT poi.id AS po_item_id, po.id AS po_id, po.po_number, p.sku, poi.received_qty AS po_received_qty,
       COALESCE(SUM(gi.accepted_qty),0)::int AS receipts_accepted_qty
     FROM purchase_order_items poi JOIN purchase_orders po ON po.id=poi.po_id JOIN products p ON p.id=poi.product_id
     LEFT JOIN goods_receipt_items gi ON gi.po_item_id=poi.id
     GROUP BY poi.id, po.id, po.po_number, p.sku HAVING poi.received_qty <> COALESCE(SUM(gi.accepted_qty),0) ORDER BY po.id`),
  duplicateVendorInvoices: (db: Db) => many(db,
    `SELECT vendor_id, vendor_invoice_no, COUNT(*)::int AS copies FROM invoices WHERE invoice_type='PURCHASE' GROUP BY vendor_id, vendor_invoice_no HAVING COUNT(*) > 1`),
  invoicePaymentMismatch: (db: Db) => many(db,
    `SELECT i.id, i.invoice_number, i.amount_paid, COALESCE(SUM(p.amount),0) AS payments_total FROM invoices i LEFT JOIN payments p ON p.invoice_id=i.id
     GROUP BY i.id HAVING i.amount_paid <> COALESCE(SUM(p.amount),0)`),
  inventoryGlMismatch: (db: Db) => many(db,
    `SELECT sub.inventory_value, gl.gl_balance, sub.inventory_value - gl.gl_balance AS difference FROM
       (SELECT COALESCE(SUM(m.qty_in * m.unit_cost) - SUM(m.qty_out * m.unit_cost),0) AS inventory_value FROM stock_movements m) sub,
       (SELECT COALESCE(SUM(l.debit - l.credit),0) AS gl_balance FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE a.code='1300') gl
     WHERE ROUND(sub.inventory_value,2) <> ROUND(gl.gl_balance,2)`),
};

export async function runAllDiagnostics(db: Db) {
  const out: Record<string, unknown[]> = {};
  for (const [k, fn] of Object.entries(diagnostics)) out[k] = await fn(db);
  return { healthy: Object.values(out).every((r) => r.length === 0), checks: out };
}
