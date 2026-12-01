import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { resetDb, as, createSo, key, stockOf, ledgerBalance, counts, idOf, pool, one } from './helpers.js';
import { faults } from '../src/lib/faults.js';
import { runAllDiagnostics } from '../src/modules/incidents/diagnostics.js';

beforeAll(resetDb);
afterEach(() => faults.failJournalPostingFor.clear());

const journalFor = (type: string, id: number) => one(pool,
  `SELECT je.entry_no, json_agg(json_build_object('code', a.code, 'debit', l.debit, 'credit', l.credit) ORDER BY l.id) AS lines
   FROM journal_entries je JOIN journal_lines l ON l.entry_id=je.id JOIN accounts a ON a.id=l.account_id
   WHERE je.source_type=$1 AND je.source_id=$2 GROUP BY je.id`, [type, id]);

describe('WORKFLOW 1: Purchase-to-Pay (end-to-end)', () => {
  it('PO → approval → receipt (partial + final) → stock/ledger → 3-way matched invoice → payment → journals → audit → PO CLOSED', async () => {
    const proc = await as('procurement');
    const mgr = await as('manager');
    const wh = await as('warehouse');
    const fin = await as('finance');
    const sku = 'EL-PCB-001';
    const stock0 = await stockOf(sku);

    // 1. create
    const created = await proc.post('/api/v1/purchase-orders').send({
      vendor_id: await idOf('vendors', 'code', 'VEN-002'), warehouse_id: await idOf('warehouses', 'code', 'WH-MUM'),
      department_id: await idOf('departments', 'code', 'OPS'), items: [{ product_id: await idOf('products', 'sku', sku), quantity: 20 }],
    });
    expect(created.status).toBe(201);
    const po = created.body.data;
    expect(po.total).toBe(44604); // 20 × 1890 = 37800 + 18%
    // 2. submit, 3. approve
    expect((await proc.post(`/api/v1/purchase-orders/${po.id}/submit`)).body.data.status).toBe('PENDING_APPROVAL');
    const pending = await mgr.get('/api/v1/approvals/pending');
    expect(pending.body.data.some((p: any) => p.id === po.id && p.within_my_limit)).toBe(true);
    expect((await mgr.post(`/api/v1/purchase-orders/${po.id}/approve`).send({ comment: 'ok' })).body.data.status).toBe('APPROVED');
    // 4–8. warehouse receives in two deliveries
    const r1 = await wh.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', key()).send({ items: [{ po_item_id: po.items[0].id, received_qty: 12 }] });
    expect(r1.body.data.purchaseOrder.status).toBe('PARTIALLY_RECEIVED');
    const r2 = await wh.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', key()).send({ items: [{ po_item_id: po.items[0].id, received_qty: 8 }] });
    expect(r2.body.data.purchaseOrder.status).toBe('RECEIVED');
    const stock1 = await stockOf(sku);
    expect(stock1.quantity).toBe(stock0.quantity + 20);
    expect(await ledgerBalance(sku)).toBe(stock1.quantity);
    expect((await journalFor('GOODS_RECEIPT', r1.body.data.receipt.id)).lines).toEqual([{ code: '1300', debit: 22680, credit: 0 }, { code: '2100', debit: 0, credit: 22680 }]);
    // 9. vendor invoice (matched)
    const inv = await fin.post('/api/v1/invoices/purchase').send({ purchase_order_id: po.id, vendor_invoice_no: 'NIM-55001' });
    expect(inv.status).toBe(201);
    expect(inv.body.data.match_status).toBe('MATCHED');
    expect(inv.body.data.total).toBe(44604);
    expect((await journalFor('PURCHASE_INVOICE', inv.body.data.id)).lines).toEqual([
      { code: '2100', debit: 37800, credit: 0 }, { code: '1400', debit: 6804, credit: 0 }, { code: '2000', debit: 0, credit: 44604 }]);
    // 10–11. payment in two parts
    const p1 = await fin.post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.body.data.id, amount: 20000, method: 'BANK_TRANSFER' });
    expect(p1.body.data.invoice.status).toBe('PARTIALLY_PAID');
    const p2 = await fin.post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.body.data.id, amount: 24604, method: 'BANK_TRANSFER' });
    expect(p2.body.data.invoice.status).toBe('PAID');
    // 12. journals
    expect((await journalFor('PAYMENT', p2.body.data.payment.id)).lines).toEqual([{ code: '2000', debit: 24604, credit: 0 }, { code: '1100', debit: 0, credit: 24604 }]);
    // PO auto-closes when fully received, invoiced and paid
    expect((await one(pool, 'SELECT status FROM purchase_orders WHERE id=$1', [po.id])).status).toBe('CLOSED');
    // 13. audit trail covers every step
    const actions = (await pool.query(`SELECT action FROM audit_logs WHERE (entity_type='PURCHASE_ORDER' AND entity_id=$1) OR (entity_type='INVOICE' AND entity_id=$2)
      OR (entity_type='PAYMENT' AND entity_id IN ($3,$4)) ORDER BY id`, [String(po.id), String(inv.body.data.id), String(p1.body.data.payment.id), String(p2.body.data.payment.id)])).rows.map((r) => r.action);
    expect(actions).toEqual(['PO_CREATED', 'PO_SUBMITTED', 'PO_APPROVED', 'GOODS_RECEIVED', 'GOODS_RECEIVED', 'INVOICE_CREATED', 'PAYMENT_RECORDED', 'PAYMENT_RECORDED']);
    // GRNI fully cleared for this PO, whole system consistent
    expect((await runAllDiagnostics(pool)).healthy).toBe(true);
  });
});

describe('WORKFLOW 2: Order-to-Cash (end-to-end)', () => {
  it('SO → stock check → confirm/reserve → fulfil → ledger → invoice → payment → journals → audit → SO CLOSED', async () => {
    const sales = await as('sales');
    const wh = await as('warehouse');
    const fin = await as('finance');
    const sku = 'TL-WRN-002';
    const s0 = await stockOf(sku);
    const so = (await createSo([[sku, 3]])).body.data;
    expect(so.total).toBe(15222); // 3 × 4300 = 12900 + 18%
    expect((await sales.post(`/api/v1/sales-orders/${so.id}/confirm`)).body.data.status).toBe('CONFIRMED');
    expect((await stockOf(sku)).reserved).toBe(s0.reserved + 3);
    expect((await wh.post(`/api/v1/sales-orders/${so.id}/fulfil`)).body.data.status).toBe('FULFILLED');
    const s1 = await stockOf(sku);
    expect(s1.quantity).toBe(s0.quantity - 3);
    expect(await ledgerBalance(sku)).toBe(s1.quantity);
    expect((await journalFor('SALES_SHIPMENT', so.id)).lines).toEqual([{ code: '5000', debit: 9450, credit: 0 }, { code: '1300', debit: 0, credit: 9450 }]);
    const inv = await sales.post('/api/v1/invoices/sales').send({ sales_order_id: so.id });
    expect(inv.status).toBe(201);
    expect(inv.body.data.status).toBe('ISSUED');
    expect((await journalFor('SALES_INVOICE', inv.body.data.id)).lines).toEqual([
      { code: '1200', debit: 15222, credit: 0 }, { code: '4000', debit: 0, credit: 12900 }, { code: '2200', debit: 0, credit: 2322 }]);
    expect((await one(pool, 'SELECT status FROM sales_orders WHERE id=$1', [so.id])).status).toBe('INVOICED');
    const pay = await fin.post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.body.data.id, amount: 15222, method: 'UPI', reference_no: 'UTR-OTC-1' });
    expect(pay.body.data.invoice.status).toBe('PAID');
    expect((await journalFor('PAYMENT', pay.body.data.payment.id)).lines).toEqual([{ code: '1100', debit: 15222, credit: 0 }, { code: '1200', debit: 0, credit: 15222 }]);
    expect((await one(pool, 'SELECT status FROM sales_orders WHERE id=$1', [so.id])).status).toBe('CLOSED');
    const actions = (await pool.query(`SELECT action FROM audit_logs WHERE entity_type='SALES_ORDER' AND entity_id=$1 ORDER BY id`, [String(so.id)])).rows.map((r) => r.action);
    expect(actions).toEqual(['SO_CREATED', 'SO_CONFIRMED', 'SO_FULFILLED']);
    expect((await one(pool, `SELECT COUNT(*)::int n FROM notifications WHERE event_type IN ('INVOICE_ISSUED','PAYMENT_RECORDED') AND (dedupe_key=$1 OR dedupe_key=$2)`, [`invoice-issued-${inv.body.data.id}`, `payment-${pay.body.data.payment.id}`])).n).toBe(2);
    expect((await runAllDiagnostics(pool)).healthy).toBe(true);
  });
});

describe('Failure during a critical workflow (capstone: commit consistently or roll back)', () => {
  it('goods receipt that fails at journal posting leaves stock, ledger, PO and journals untouched; retry with same key succeeds exactly once', async () => {
    const proc = await as('procurement');
    const created = await proc.post('/api/v1/purchase-orders').send({
      vendor_id: await idOf('vendors', 'code', 'VEN-001'), warehouse_id: 1, department_id: await idOf('departments', 'code', 'OPS'),
      items: [{ product_id: await idOf('products', 'sku', 'RM-STL-001'), quantity: 5 }],
    });
    const po = created.body.data;
    await proc.post(`/api/v1/purchase-orders/${po.id}/submit`).expect(200);
    await (await as('manager')).post(`/api/v1/purchase-orders/${po.id}/approve`).send({}).expect(200);
    const s0 = await stockOf('RM-STL-001');
    const c0 = await counts();
    const k = key();
    faults.failJournalPostingFor.add('GOODS_RECEIPT');
    const wh = await as('warehouse');
    const fail = await wh.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', k).send({ items: [{ po_item_id: po.items[0].id, received_qty: 5 }] });
    expect(fail.status).toBe(500);
    expect(fail.body.error.message).toBe('An unexpected error occurred'); // no internals leaked
    expect(await stockOf('RM-STL-001')).toEqual(s0);
    expect(await counts()).toEqual(c0);
    const poRow = await one(pool, 'SELECT status FROM purchase_orders WHERE id=$1', [po.id]);
    expect(poRow.status).toBe('APPROVED');
    expect((await one(pool, 'SELECT received_qty FROM purchase_order_items WHERE po_id=$1', [po.id])).received_qty).toBe(0);

    faults.failJournalPostingFor.clear();
    const ok = await wh.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', k).send({ items: [{ po_item_id: po.items[0].id, received_qty: 5 }] });
    expect(ok.status).toBe(201);
    const again = await wh.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', k).send({ items: [{ po_item_id: po.items[0].id, received_qty: 5 }] });
    expect(again.body.data.replayed).toBe(true);
    expect((await stockOf('RM-STL-001')).quantity).toBe(s0.quantity + 5);
    expect((await runAllDiagnostics(pool)).healthy).toBe(true);
  });

  it('payment failing at journal posting does not mark the invoice paid', async () => {
    const so = (await createSo([['EL-SEN-002', 1]])).body.data;
    await (await as('sales')).post(`/api/v1/sales-orders/${so.id}/confirm`).expect(200);
    await (await as('warehouse')).post(`/api/v1/sales-orders/${so.id}/fulfil`).expect(200);
    const inv = (await (await as('sales')).post('/api/v1/invoices/sales').send({ sales_order_id: so.id })).body.data;
    faults.failJournalPostingFor.add('PAYMENT');
    const r = await (await as('finance')).post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.id, amount: inv.total, method: 'CASH' });
    expect(r.status).toBe(500);
    const row = await one(pool, 'SELECT status, amount_paid FROM invoices WHERE id=$1', [inv.id]);
    expect(row).toEqual({ status: 'ISSUED', amount_paid: 0 });
    expect((await one(pool, 'SELECT COUNT(*)::int n FROM payments WHERE invoice_id=$1', [inv.id])).n).toBe(0);
  });
});
