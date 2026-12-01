import { describe, it, expect, beforeAll } from 'vitest';
import { resetDb, as, createSo, stockOf, ledgerBalance, pool, one } from './helpers.js';

beforeAll(resetDb);

describe('Sales orders', () => {
  it('creates a sales order with computed totals', async () => {
    const r = await createSo([['EL-SEN-002', 4]]);
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe('DRAFT');
    expect(r.body.data.subtotal).toBe(4600); // 4 × 1150
    expect(r.body.data.tax_total).toBe(828);
  });

  it('rejects insufficient stock and invalid quantities', async () => {
    const s = await stockOf('OF-CHR-003');
    const r = await createSo([['OF-CHR-003', s.quantity + 1]]);
    expect(r.status).toBe(422);
    expect(r.body.error.details.shortages[0].sku).toBe('OF-CHR-003');
    expect((await createSo([['OF-CHR-003', 0]])).status).toBe(400);
    expect((await createSo([['OF-CHR-003', 1.5 as any]])).status).toBe(400);
  });

  it('confirm reserves stock; reservation cannot exceed availability', async () => {
    const before = await stockOf('TL-DRL-001');
    const so = (await createSo([['TL-DRL-001', before.quantity - before.reserved]])).body.data;
    const s = await as('sales');
    const c = await s.post(`/api/v1/sales-orders/${so.id}/confirm`);
    expect(c.status).toBe(200);
    expect(c.body.data.status).toBe('CONFIRMED');
    expect((await stockOf('TL-DRL-001')).reserved).toBe(before.reserved + so.items[0].quantity);
    // A second order for the same stock passes creation-time check? No — available is now 0.
    expect((await createSo([['TL-DRL-001', 1]])).status).toBe(422);
    // Stock adjustment cannot take stock below reserved
    const adj = await (await as('warehouse')).post('/api/v1/inventory/adjustments').send({ product_id: so.items[0].product_id, warehouse_id: 1, direction: 'OUT', quantity: 1, reason: 'Attempt below reserved' });
    expect(adj.status).toBe(422);
    // cancel releases reservation
    await s.post(`/api/v1/sales-orders/${so.id}/cancel`).expect(200);
    expect((await stockOf('TL-DRL-001')).reserved).toBe(before.reserved);
  });

  it('fulfils once: deducts stock, writes SALES_SHIPMENT ledger and COGS journal', async () => {
    const before = await stockOf('RM-STL-002');
    const so = (await createSo([['RM-STL-002', 10]])).body.data;
    await (await as('sales')).post(`/api/v1/sales-orders/${so.id}/confirm`).expect(200);
    const w = await as('warehouse');
    const f = await w.post(`/api/v1/sales-orders/${so.id}/fulfil`);
    expect(f.status).toBe(200);
    expect(f.body.data.status).toBe('FULFILLED');
    const after = await stockOf('RM-STL-002');
    expect(after.quantity).toBe(before.quantity - 10);
    expect(after.reserved).toBe(before.reserved);
    expect(await ledgerBalance('RM-STL-002')).toBe(after.quantity);
    const cogs = await one(pool, `SELECT (SELECT SUM(debit) FROM journal_lines WHERE entry_id=je.id) d FROM journal_entries je WHERE source_type='SALES_SHIPMENT' AND source_id=$1`, [so.id]);
    expect(cogs.d).toBe(6400); // 10 × 640 purchase price

    // duplicate fulfilment rejected, stock unchanged
    const dup = await w.post(`/api/v1/sales-orders/${so.id}/fulfil`);
    expect(dup.status).toBe(409);
    expect((await stockOf('RM-STL-002')).quantity).toBe(after.quantity);
  });

  it('concurrent fulfil requests deduct stock exactly once', async () => {
    const before = await stockOf('PK-WRP-002');
    const so = (await createSo([['PK-WRP-002', 5]])).body.data;
    await (await as('sales')).post(`/api/v1/sales-orders/${so.id}/confirm`).expect(200);
    const w = await as('warehouse');
    const rs = await Promise.all([1, 2, 3].map(() => w.post(`/api/v1/sales-orders/${so.id}/fulfil`)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await stockOf('PK-WRP-002')).quantity).toBe(before.quantity - 5);
    expect((await one(pool, `SELECT COUNT(*)::int n FROM stock_movements WHERE reference_type='SALES_ORDER' AND reference_id=$1`, [so.id])).n).toBe(1);
  });

  it('cannot fulfil a draft order or invoice an unfulfilled order', async () => {
    const so = (await createSo([['PK-BOX-001', 3]])).body.data;
    expect((await (await as('warehouse')).post(`/api/v1/sales-orders/${so.id}/fulfil`)).status).toBe(409);
    expect((await (await as('sales')).post('/api/v1/invoices/sales').send({ sales_order_id: so.id })).status).toBe(409);
  });
});
