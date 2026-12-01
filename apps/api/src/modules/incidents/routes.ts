import { Router, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import { pool, one, withTransaction } from '../../db.js';
import { config } from '../../config.js';
import { asyncHandler, ok } from '../../lib/http.js';
import { AppError, businessRule, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { faults } from '../../lib/faults.js';
import { requirePermission } from '../../middleware/auth.js';
import { ACC } from '../finance/accounts.js';
import { nextNumber } from '../../lib/numbering.js';
import { diagnostics, runAllDiagnostics } from './diagnostics.js';
import { createGoodsReceipt } from '../procurement/routes.js';

export const incidentsRouter = Router();

interface Scenario {
  key: string; title: string; severity: 'HIGH' | 'MEDIUM'; description: string; rootCause: string; prevention: string;
  diagnose: () => Promise<unknown>;
  inject: (req: Request) => Promise<unknown>;
  recover: (req: Request) => Promise<unknown>;
}

const failedReceiptState: { poId?: number; key?: string; items?: { po_item_id: number; received_qty: number; damaged_qty: number }[] } = {};

async function snapshotPo(poId: number) {
  return one(pool,
    `SELECT po.po_number, po.status,
       (SELECT COALESCE(SUM(received_qty),0)::int FROM purchase_order_items WHERE po_id=po.id) AS received_units,
       (SELECT COUNT(*)::int FROM goods_receipts WHERE po_id=po.id) AS receipts,
       (SELECT COALESCE(SUM(i.quantity),0)::int FROM inventory i WHERE i.warehouse_id=po.warehouse_id AND i.product_id IN (SELECT product_id FROM purchase_order_items WHERE po_id=po.id)) AS stock_units,
       (SELECT COUNT(*)::int FROM journal_entries WHERE source_type='GOODS_RECEIPT' AND source_id IN (SELECT id FROM goods_receipts WHERE po_id=po.id)) AS journals
     FROM purchase_orders po WHERE po.id=$1`, [poId]);
}

const scenarios: Scenario[] = [
  {
    key: 'ledger-imbalance', title: 'Unbalanced journal entry (ledger imbalance)', severity: 'HIGH',
    description: 'A legacy bulk-load script bypassed the posting service and wrote a one-sided journal (debit ₹500 vs credit ₹450). The trial balance no longer balances.',
    rootCause: 'Direct table writes with the balance trigger disabled — controls bypassed outside the application.',
    prevention: 'Deferred constraint trigger enforces Σdebit = Σcredit at COMMIT; all postings go through postJournal(); DB role for apps should not own tables in production.',
    diagnose: () => diagnostics.unbalancedJournals(pool),
    inject: (req) => withTransaction(async (c) => {
      await c.query('ALTER TABLE journal_lines DISABLE TRIGGER trg_journal_balance');
      const period = await one(c, `SELECT id FROM financial_periods WHERE CURRENT_DATE BETWEEN start_date AND end_date`);
      if (!period) throw businessRule('No open period for today');
      const no = await nextNumber(c, 'seq_journal');
      const je = await one(c, `INSERT INTO journal_entries (entry_no, entry_date, period_id, description, source_type, created_by) VALUES ($1, CURRENT_DATE, $2, 'LEGACY IMPORT: office supplies (corrupted)', 'MANUAL', $3) RETURNING id, entry_no`, [no, period.id, req.user!.id]);
      await c.query(`INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ($1,(SELECT id FROM accounts WHERE code=$2),500,0),($1,(SELECT id FROM accounts WHERE code=$3),0,450)`, [je.id, ACC.OPEX, ACC.BANK]);
      await c.query('ALTER TABLE journal_lines ENABLE TRIGGER trg_journal_balance');
      await audit(c, req, 'INCIDENT_INJECTED', 'INCIDENT', 'ledger-imbalance', { entryNo: je.entry_no });
      return { injected: je.entry_no };
    }),
    recover: (req) => withTransaction(async (c) => {
      const bad = await diagnostics.unbalancedJournals(c);
      const fixed: string[] = [];
      for (const e of bad as any[]) {
        const diff = Math.round(e.difference * 100) / 100;
        // Balance with a suspense line (standard practice) pending investigation; trigger re-validates at commit.
        await c.query(`INSERT INTO journal_lines (entry_id, account_id, debit, credit, memo) VALUES ($1,(SELECT id FROM accounts WHERE code=$2),$3,$4,'Incident fix: suspense pending investigation')`,
          [e.id, ACC.SUSPENSE, diff < 0 ? -diff : 0, diff > 0 ? diff : 0]);
        fixed.push(e.entry_no);
      }
      await audit(c, req, 'INCIDENT_RECOVERED', 'INCIDENT', 'ledger-imbalance', { fixed });
      return { fixed };
    }),
  },
  {
    key: 'duplicate-invoice', title: 'Duplicate vendor invoice posting attempt', severity: 'HIGH',
    description: 'A vendor re-sent the same invoice number. An AP clerk (or a retried integration) tries to record it again, which would double the payable.',
    rootCause: 'Retries / human re-entry of an already-recorded vendor invoice number.',
    prevention: 'Partial unique index uq_vendor_invoice_no(vendor_id, vendor_invoice_no) + service-level duplicate check + uq_journal_source prevents a second journal for the same document.',
    diagnose: async () => ({ duplicates: await diagnostics.duplicateVendorInvoices(pool) }),
    inject: async (req) => {
      const inv = await one(pool, `SELECT * FROM invoices WHERE invoice_type='PURCHASE' ORDER BY id LIMIT 1`);
      if (!inv) throw businessRule('Seed data has no purchase invoice to duplicate');
      try {
        await withTransaction(async (c) => {
          await c.query(`INSERT INTO invoices (invoice_number, invoice_type, vendor_id, purchase_order_id, vendor_invoice_no, invoice_date, due_date, subtotal, tax_total, total, created_by)
            VALUES ($1,'PURCHASE',$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [`DUP-${Date.now()}`, inv.vendor_id, inv.purchase_order_id, inv.vendor_invoice_no, inv.invoice_date, inv.due_date, inv.subtotal, inv.tax_total, inv.total, req.user!.id]);
        });
        return { blocked: false };
      } catch (e: any) {
        await audit(pool, req, 'INCIDENT_INJECTED', 'INCIDENT', 'duplicate-invoice', { blockedBy: e.constraint, vendorInvoiceNo: inv.vendor_invoice_no });
        return { blocked: true, constraint: e.constraint, vendorInvoiceNo: inv.vendor_invoice_no, message: 'Duplicate rejected by database constraint; no payable or journal was created.' };
      }
    },
    recover: async () => ({ message: 'No recovery needed: the duplicate was prevented. Verify with diagnosis (0 duplicates).' }),
  },
  {
    key: 'stock-mismatch', title: 'Incorrect stock / valuation (inventory ≠ ledger)', severity: 'HIGH',
    description: 'A manual SQL "fix" added 7 units directly to the inventory table without a ledger movement, inflating stock and valuation.',
    rootCause: 'Stock changed outside postStockMovement(); the stock ledger is the source of truth.',
    prevention: 'All stock changes go through the ledger service; ledger is append-only (trigger); nightly reconciliation (FastAPI /finance/reconciliation/inventory).',
    diagnose: () => diagnostics.stockLedgerMismatch(pool),
    inject: (req) => withTransaction(async (c) => {
      const row = await one(c, `SELECT product_id, warehouse_id FROM inventory WHERE quantity > 0 ORDER BY product_id LIMIT 1`);
      if (!row) throw businessRule('No stocked product to corrupt');
      await c.query('UPDATE inventory SET quantity = quantity + 7 WHERE product_id=$1 AND warehouse_id=$2', [row.product_id, row.warehouse_id]);
      await audit(c, req, 'INCIDENT_INJECTED', 'INCIDENT', 'stock-mismatch', row);
      return { injected: row };
    }),
    recover: (req) => withTransaction(async (c) => {
      const bad = await diagnostics.stockLedgerMismatch(c);
      for (const r of bad as any[]) {
        await c.query('UPDATE inventory SET quantity=$3, updated_at=now() WHERE product_id=$1 AND warehouse_id=$2', [r.product_id, r.warehouse_id, r.ledger_qty]);
      }
      await audit(c, req, 'INCIDENT_RECOVERED', 'INCIDENT', 'stock-mismatch', { resynced: bad.length });
      return { resyncedToLedger: bad };
    }),
  },
  {
    key: 'failed-receipt', title: 'Partial workflow: goods receipt fails at journal posting', severity: 'HIGH',
    description: 'Fault injection makes journal posting fail in the middle of a goods receipt (after stock + ledger writes). Verifies nothing is half-committed.',
    rootCause: 'Downstream failure (finance posting) inside a multi-step workflow.',
    prevention: 'Single DB transaction for receipt → stock → ledger → journal → PO status; Idempotency-Key makes the retry exactly-once.',
    diagnose: async () => (failedReceiptState.poId ? { po: await snapshotPo(failedReceiptState.poId), faultArmed: faults.failJournalPostingFor.has('GOODS_RECEIPT') } : { message: 'Not injected yet' }),
    inject: async (req) => {
      const po = await one(pool, `SELECT po.id FROM purchase_orders po WHERE po.status IN ('APPROVED','ORDERED','PARTIALLY_RECEIVED')
         AND EXISTS (SELECT 1 FROM purchase_order_items i WHERE i.po_id=po.id AND i.received_qty < i.quantity) ORDER BY po.id LIMIT 1`);
      if (!po) throw businessRule('No open purchase order available to receive against');
      const item = await one(pool, `SELECT id, quantity - received_qty AS remaining FROM purchase_order_items WHERE po_id=$1 AND received_qty < quantity ORDER BY id LIMIT 1`, [po.id]);
      failedReceiptState.poId = po.id;
      failedReceiptState.key = `incident-${randomUUID()}`;
      failedReceiptState.items = [{ po_item_id: item.id, received_qty: Math.min(1, item.remaining), damaged_qty: 0 }];
      const before = await snapshotPo(po.id);
      faults.failJournalPostingFor.add('GOODS_RECEIPT');
      let error = '';
      try { await createGoodsReceipt(req, po.id, failedReceiptState.key, { items: failedReceiptState.items }); }
      catch (e: any) { error = e.message; }
      const after = await snapshotPo(po.id);
      await audit(pool, req, 'INCIDENT_INJECTED', 'INCIDENT', 'failed-receipt', { po: before?.po_number, error });
      return { error, before, after, rolledBack: JSON.stringify(before) === JSON.stringify(after) };
    },
    recover: async (req) => {
      faults.failJournalPostingFor.delete('GOODS_RECEIPT');
      if (!failedReceiptState.poId) throw businessRule('Inject the incident first');
      const first = await createGoodsReceipt(req, failedReceiptState.poId, failedReceiptState.key!, { items: failedReceiptState.items! });
      const retry = await createGoodsReceipt(req, failedReceiptState.poId, failedReceiptState.key!, { items: failedReceiptState.items! });
      await audit(pool, req, 'INCIDENT_RECOVERED', 'INCIDENT', 'failed-receipt', { grn: first.body.receipt.grn_number });
      return { faultCleared: true, grn: first.body.receipt.grn_number, duplicateRetryReplayed: retry.body.replayed, po: await snapshotPo(failedReceiptState.poId) };
    },
  },
  {
    key: 'po-receipt-mismatch', title: 'Data mismatch between PO and goods receipts', severity: 'MEDIUM',
    description: 'A purchase order line\'s received quantity was overwritten and no longer equals the sum of its goods-receipt lines (inconsistent module data).',
    rootCause: 'Denormalised counter (purchase_order_items.received_qty) edited outside the receipt workflow.',
    prevention: 'Counter updated only inside the receipt transaction; reconciliation check flags drift; recovery recomputes from receipts (source documents).',
    diagnose: () => diagnostics.poReceiptMismatch(pool),
    inject: (req) => withTransaction(async (c) => {
      const it = await one(c, `SELECT poi.id, po.po_number FROM purchase_order_items poi JOIN purchase_orders po ON po.id=poi.po_id WHERE poi.received_qty > poi.invoiced_qty ORDER BY poi.id LIMIT 1`);
      if (!it) throw businessRule('No received PO line that can be corrupted');
      await c.query('UPDATE purchase_order_items SET received_qty = received_qty - 1 WHERE id=$1', [it.id]);
      await audit(c, req, 'INCIDENT_INJECTED', 'INCIDENT', 'po-receipt-mismatch', it);
      return { injected: it };
    }),
    recover: (req) => withTransaction(async (c) => {
      const bad = await diagnostics.poReceiptMismatch(c);
      const pos = new Set<number>();
      for (const r of bad as any[]) {
        await c.query('UPDATE purchase_order_items SET received_qty=$2 WHERE id=$1', [r.po_item_id, r.receipts_accepted_qty]);
        pos.add(r.po_id);
      }
      for (const poId of pos) {
        await c.query(`UPDATE purchase_orders SET status = CASE
            WHEN NOT EXISTS (SELECT 1 FROM purchase_order_items WHERE po_id=$1 AND received_qty < quantity) THEN (CASE WHEN status='CLOSED' THEN 'CLOSED' ELSE 'RECEIVED' END)
            WHEN EXISTS (SELECT 1 FROM purchase_order_items WHERE po_id=$1 AND received_qty > 0) THEN 'PARTIALLY_RECEIVED' ELSE status END WHERE id=$1`, [poId]);
      }
      await audit(c, req, 'INCIDENT_RECOVERED', 'INCIDENT', 'po-receipt-mismatch', { lines: bad.length });
      return { recomputed: bad };
    }),
  },
];

incidentsRouter.use((_req, _res, next) => (config.enableIncidentLab ? next() : next(new AppError(404, 'NOT_FOUND', 'Incident lab disabled'))));

incidentsRouter.get('/', requirePermission('incident:manage'), asyncHandler(async (_req, res) => {
  const list = [];
  for (const s of scenarios) list.push({ key: s.key, title: s.title, severity: s.severity, description: s.description, rootCause: s.rootCause, prevention: s.prevention, diagnosis: await s.diagnose() });
  ok(res, list);
}));

incidentsRouter.get('/health-check', requirePermission('incident:manage', 'audit:read'), asyncHandler(async (_req, res) => {
  ok(res, await runAllDiagnostics(pool));
}));

for (const action of ['inject', 'recover', 'diagnose'] as const) {
  incidentsRouter.post(`/:key/${action}`, requirePermission('incident:manage'), asyncHandler(async (req, res) => {
    const s = scenarios.find((x) => x.key === req.params.key);
    if (!s) throw notFound('Incident scenario');
    const result = action === 'diagnose' ? await s.diagnose() : await s[action](req);
    ok(res, { scenario: s.key, action, result, diagnosisAfter: await s.diagnose() });
  }));
}
