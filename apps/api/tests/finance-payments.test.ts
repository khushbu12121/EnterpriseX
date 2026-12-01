import { describe, it, expect, beforeAll } from 'vitest';
import { resetDb, as, createPo, createSo, key, counts, pool, one } from './helpers.js';
import { validateJournalLines } from '../src/modules/finance/posting.js';
import { computeLine } from '../src/lib/money.js';

beforeAll(resetDb);

async function salesInvoice(items: [string, number][] = [['EL-SEN-002', 2]]) {
  const so = (await createSo(items)).body.data;
  await (await as('sales')).post(`/api/v1/sales-orders/${so.id}/confirm`).expect(200);
  await (await as('warehouse')).post(`/api/v1/sales-orders/${so.id}/fulfil`).expect(200);
  const r = await (await as('sales')).post('/api/v1/invoices/sales').send({ sales_order_id: so.id });
  expect(r.status).toBe(201);
  return r.body.data;
}

describe('Journal validation & posting', () => {
  it('unit: balanced lines pass, unbalanced / one-sided / mixed lines fail', () => {
    expect(validateJournalLines([{ accountCode: '5200', debit: 100 }, { accountCode: '1100', credit: 100 }]).total).toBe(100);
    expect(() => validateJournalLines([{ accountCode: '5200', debit: 100 }, { accountCode: '1100', credit: 99.99 }])).toThrow(/unbalanced/);
    expect(() => validateJournalLines([{ accountCode: '5200', debit: 100 }])).toThrow(/two/);
    expect(() => validateJournalLines([{ accountCode: '5200', debit: 10, credit: 10 }, { accountCode: '1100', credit: 0, debit: 0 }])).toThrow();
    // float safety: 0.1 + 0.2 vs 0.3
    expect(validateJournalLines([{ accountCode: 'a', debit: 0.1 }, { accountCode: 'b', debit: 0.2 }, { accountCode: 'c', credit: 0.3 }]).total).toBe(0.3);
  });

  it('unit: tax computed per line in paise without float drift', () => {
    expect(computeLine({ quantity: 3, unit_price: 33.33, tax_rate: 18 })).toEqual({ line_subtotal: 99.99, line_tax: 18, line_total: 117.99 });
    expect(computeLine({ quantity: 100, unit_price: 42, tax_rate: 12 })).toEqual({ line_subtotal: 4200, line_tax: 504, line_total: 4704 });
  });

  it('posts a balanced manual journal', async () => {
    const r = await (await as('finance')).post('/api/v1/finance/journals').send({
      description: 'Office electricity bill', lines: [{ account_code: '5200', debit: 12500.5 }, { account_code: '1100', credit: 12500.5 }],
    });
    expect(r.status).toBe(201);
    expect(r.body.data.entry_no).toMatch(/^JE-/);
  });

  it('rejects an unbalanced manual journal (API) with nothing persisted', async () => {
    const c0 = await counts();
    const r = await (await as('finance')).post('/api/v1/finance/journals').send({
      description: 'Bad entry', lines: [{ account_code: '5200', debit: 100 }, { account_code: '1100', credit: 90 }],
    });
    expect(r.status).toBe(422);
    expect(r.body.error.message).toMatch(/unbalanced/);
    expect(await counts()).toEqual(c0);
    expect((await (await as('finance')).post('/api/v1/finance/journals').send({ description: 'Unknown account', lines: [{ account_code: '7777', debit: 1 }, { account_code: '1100', credit: 1 }] })).status).toBe(422);
  });

  it('database trigger rejects unbalanced lines even when the service is bypassed', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const p = await client.query(`SELECT id FROM financial_periods WHERE CURRENT_DATE BETWEEN start_date AND end_date`);
      const je = await client.query(`INSERT INTO journal_entries (entry_no, entry_date, period_id, description) VALUES ('JE-RAW-1', CURRENT_DATE, $1, 'raw') RETURNING id`, [p.rows[0].id]);
      await client.query(`INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ($1, 1, 100, 0), ($1, 2, 0, 90)`, [je.rows[0].id]);
      await expect(client.query('COMMIT')).rejects.toThrow(/unbalanced/);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
    expect(await one(pool, `SELECT * FROM journal_entries WHERE entry_no='JE-RAW-1'`)).toBeUndefined();
  });

  it('rejects postings into a closed period', async () => {
    const closed = await one(pool, `SELECT * FROM financial_periods WHERE status='CLOSED' LIMIT 1`);
    const r = await (await as('finance')).post('/api/v1/finance/journals').send({
      entry_date: closed.start_date, description: 'Backdated entry', lines: [{ account_code: '5200', debit: 10 }, { account_code: '1100', credit: 10 }],
    });
    expect(r.status).toBe(422);
    expect(r.body.error.message).toMatch(/closed/);
  });

  it('reverses a manual journal exactly once and keeps the trial balance balanced', async () => {
    const fin = await as('finance');
    const je = (await fin.post('/api/v1/finance/journals').send({ description: 'Entry to reverse', lines: [{ account_code: '5200', debit: 999 }, { account_code: '1100', credit: 999 }] })).body.data;
    expect((await fin.post(`/api/v1/finance/journals/${je.id}/reverse`).send({ reason: 'Posted twice by mistake' })).status).toBe(201);
    expect((await fin.post(`/api/v1/finance/journals/${je.id}/reverse`).send({ reason: 'Posted twice by mistake' })).status).toBe(422);
    const tb = await fin.get('/api/v1/finance/trial-balance');
    expect(tb.body.data.balanced).toBe(true);
  });

  it('exports journals as accounting CSV', async () => {
    const r = await (await as('finance')).get('/api/v1/finance/journals/export.csv');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.text.split('\n')[0]).toBe('entry_no,entry_date,description,source_type,source_id,account_code,account_name,debit,credit,memo');
  });
});

describe('Payments', () => {
  it('records a valid full payment → PAID, journal Dr Bank / Cr AR, SO CLOSED', async () => {
    const inv = await salesInvoice();
    const r = await (await as('finance')).post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.id, amount: inv.total, method: 'UPI', reference_no: 'UTR123' });
    expect(r.status).toBe(201);
    expect(r.body.data.invoice.status).toBe('PAID');
    expect(r.body.data.invoice.outstanding).toBe(0);
    const so = await one(pool, 'SELECT status FROM sales_orders WHERE id=$1', [inv.sales_order_id]);
    expect(so.status).toBe('CLOSED');
    const je = await one(pool, `SELECT * FROM journal_entries WHERE source_type='PAYMENT' AND source_id=$1`, [r.body.data.payment.id]);
    expect(je).toBeTruthy();
  });

  it('supports partial payments then final settlement', async () => {
    const inv = await salesInvoice([['EL-PSU-004', 3]]); // 3×1890=5670 +18% = 6690.6
    const fin = await as('finance');
    const p1 = await fin.post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.id, amount: 1000, method: 'CASH' });
    expect(p1.body.data.invoice.status).toBe('PARTIALLY_PAID');
    expect(p1.body.data.invoice.outstanding).toBe(5690.6);
    const p2 = await fin.post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.id, amount: 5690.6, method: 'BANK_TRANSFER' });
    expect(p2.body.data.invoice.status).toBe('PAID');
  });

  it('rejects payments exceeding the outstanding balance, zero or negative amounts', async () => {
    const inv = await salesInvoice();
    const fin = await as('finance');
    const r = await fin.post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.id, amount: inv.total + 0.01, method: 'CASH' });
    expect(r.status).toBe(422);
    expect(r.body.error.message).toMatch(/exceeds outstanding/);
    expect((await fin.post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.id, amount: 0, method: 'CASH' })).status).toBe(400);
    expect((await fin.post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.id, amount: -5, method: 'CASH' })).status).toBe(400);
    expect((await fin.post('/api/v1/payments').send({ invoice_id: inv.id, amount: 5, method: 'CASH' })).status).toBe(400); // no key
  });

  it('prevents duplicate payment processing (idempotent replay, key reuse conflict)', async () => {
    const inv = await salesInvoice();
    const fin = await as('finance');
    const k = key();
    const a = await fin.post('/api/v1/payments').set('Idempotency-Key', k).send({ invoice_id: inv.id, amount: 100, method: 'CASH' });
    const b = await fin.post('/api/v1/payments').set('Idempotency-Key', k).send({ invoice_id: inv.id, amount: 100, method: 'CASH' });
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.data.replayed).toBe(true);
    expect((await one(pool, 'SELECT amount_paid FROM invoices WHERE id=$1', [inv.id])).amount_paid).toBe(100);
    const c = await fin.post('/api/v1/payments').set('Idempotency-Key', k).send({ invoice_id: inv.id, amount: 200, method: 'CASH' });
    expect(c.status).toBe(409);
  });

  it('concurrent payments cannot over-pay an invoice', async () => {
    const inv = await salesInvoice();
    const fin = await as('finance');
    const half = Math.round((inv.total / 2) * 100) / 100 + 1; // two of these exceed total
    const rs = await Promise.all([1, 2].map(() => fin.post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.id, amount: half, method: 'CASH' })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 422]);
    const row = await one(pool, 'SELECT amount_paid, total FROM invoices WHERE id=$1', [inv.id]);
    expect(row.amount_paid).toBeLessThanOrEqual(row.total);
  });

  it('cannot pay a fully paid invoice', async () => {
    const inv = await salesInvoice();
    const fin = await as('finance');
    await fin.post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.id, amount: inv.total, method: 'CASH' }).expect(201);
    const r = await fin.post('/api/v1/payments').set('Idempotency-Key', key()).send({ invoice_id: inv.id, amount: 1, method: 'CASH' });
    expect(r.status).toBe(422);
  });
});

describe('Invoices', () => {
  it('prevents duplicate sales invoices for the same order', async () => {
    const inv = await salesInvoice();
    const r = await (await as('sales')).post('/api/v1/invoices/sales').send({ sales_order_id: inv.sales_order_id });
    expect(r.status).toBe(409);
  });

  it('three-way match: rejects quantity above received and price mismatch; prevents duplicate vendor invoice numbers', async () => {
    const po = await createPo({ items: [['RM-ALU-003', 10]] });
    const w = await as('warehouse');
    await w.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', key()).send({ items: [{ po_item_id: po.items[0].id, received_qty: 6 }] }).expect(201);
    const fin = await as('finance');
    const qty = await fin.post('/api/v1/invoices/purchase').send({ purchase_order_id: po.id, vendor_invoice_no: 'SS-9001', items: [{ po_item_id: po.items[0].id, quantity: 7, unit_price: 1120 }] });
    expect(qty.status).toBe(422);
    expect(qty.body.error.details.mismatches[0].issue).toBe('QUANTITY');
    const price = await fin.post('/api/v1/invoices/purchase').send({ purchase_order_id: po.id, vendor_invoice_no: 'SS-9001', items: [{ po_item_id: po.items[0].id, quantity: 6, unit_price: 1200 }] });
    expect(price.body.error.details.mismatches[0].issue).toBe('PRICE');
    const ok = await fin.post('/api/v1/invoices/purchase').send({ purchase_order_id: po.id, vendor_invoice_no: 'SS-9001' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.match_status).toBe('MATCHED');
    expect(ok.body.data.subtotal).toBe(6720);
    const dup = await fin.post('/api/v1/invoices/purchase').send({ purchase_order_id: po.id, vendor_invoice_no: 'SS-9001' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.message).toMatch(/Duplicate vendor invoice/);
  });

  it('cannot record a vendor invoice before goods are received', async () => {
    const po = await createPo();
    const r = await (await as('finance')).post('/api/v1/invoices/purchase').send({ purchase_order_id: po.id, vendor_invoice_no: 'EARLY-1' });
    expect(r.status).toBe(422);
  });

  it('flags overdue invoices via display status', async () => {
    const inv = await salesInvoice();
    await pool.query(`UPDATE invoices SET invoice_date = CURRENT_DATE - 60, due_date = CURRENT_DATE - 30 WHERE id=$1`, [inv.id]);
    const r = await (await as('finance')).get(`/api/v1/invoices/${inv.id}`);
    expect(r.body.data.display_status).toBe('OVERDUE');
    expect(r.body.data.status).toBe('ISSUED');
  });
});

describe('Payments – concurrency with the same key', () => {
  it('concurrent duplicate submissions with one key create exactly one payment', async () => {
    const inv = await salesInvoice();
    const fin = await as('finance');
    const k = key();
    const rs = await Promise.all([1, 2, 3].map(() => fin.post('/api/v1/payments').set('Idempotency-Key', k).send({ invoice_id: inv.id, amount: inv.total, method: 'CASH' })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect((await one(pool, 'SELECT COUNT(*)::int n FROM payments WHERE invoice_id=$1', [inv.id])).n).toBe(1);
  });
});
