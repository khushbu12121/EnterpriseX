import { describe, it, expect, beforeAll } from 'vitest';
import { resetDb, as, createPo, receiveAll, key, stockOf, ledgerBalance, counts, idOf, pool, one } from './helpers.js';

beforeAll(resetDb);

describe('Goods receipt', () => {
  it('records a full receipt: stock up, ledger movement, GRNI journal, PO RECEIVED', async () => {
    const before = await stockOf('RM-STL-001');
    const po = await createPo({ items: [['RM-STL-001', 10]] });
    const r = await receiveAll(po);
    expect(r.status).toBe(201);
    expect(r.body.data.receipt.grn_number).toMatch(/^GRN-/);
    expect(r.body.data.purchaseOrder.status).toBe('RECEIVED');
    const after = await stockOf('RM-STL-001');
    expect(after.quantity).toBe(before.quantity + 10);
    expect(await ledgerBalance('RM-STL-001')).toBe(after.quantity);
    const mv = await one(pool, `SELECT * FROM stock_movements WHERE reference_type='GOODS_RECEIPT' AND reference_id=$1`, [r.body.data.receipt.id]);
    expect(mv.movement_type).toBe('PURCHASE_RECEIPT');
    expect(mv.qty_in).toBe(10);
    expect(mv.balance_after).toBe(after.quantity);
    const je = await one(pool, `SELECT je.*, (SELECT SUM(debit) FROM journal_lines WHERE entry_id=je.id) d FROM journal_entries je WHERE source_type='GOODS_RECEIPT' AND source_id=$1`, [r.body.data.receipt.id]);
    expect(je.d).toBe(28500);
  });

  it('supports partial receipts and damaged quantities', async () => {
    const po = await createPo({ items: [['EL-SEN-002', 20]] });
    const w = await as('warehouse');
    const before = await stockOf('EL-SEN-002');
    const r1 = await w.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', key())
      .send({ items: [{ po_item_id: po.items[0].id, received_qty: 8, damaged_qty: 2 }] });
    expect(r1.status).toBe(201);
    expect(r1.body.data.purchaseOrder.status).toBe('PARTIALLY_RECEIVED');
    expect(r1.body.data.purchaseOrder.items[0].received_qty).toBe(6); // accepted only
    expect(r1.body.data.purchaseOrder.items[0].damaged_qty).toBe(2);
    expect((await stockOf('EL-SEN-002')).quantity).toBe(before.quantity + 6);
    const r2 = await w.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', key())
      .send({ items: [{ po_item_id: po.items[0].id, received_qty: 14, damaged_qty: 0 }] });
    expect(r2.status).toBe(201);
    expect(r2.body.data.purchaseOrder.status).toBe('RECEIVED');
  });

  it('rejects over-receipt and invalid quantities without side effects', async () => {
    const po = await createPo({ items: [['PK-BOX-001', 50]] });
    const w = await as('warehouse');
    const c0 = await counts();
    const over = await w.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', key())
      .send({ items: [{ po_item_id: po.items[0].id, received_qty: 51 }] });
    expect(over.status).toBe(422);
    expect(over.body.error.message).toMatch(/Over-receipt/);
    expect((await w.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', key()).send({ items: [{ po_item_id: po.items[0].id, received_qty: -1 }] })).status).toBe(400);
    expect((await w.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', key()).send({ items: [{ po_item_id: po.items[0].id, received_qty: 2, damaged_qty: 3 }] })).status).toBe(422);
    expect((await w.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', key()).send({ items: [{ po_item_id: 999999, received_qty: 1 }] })).status).toBe(422);
    expect((await w.post(`/api/v1/purchase-orders/${po.id}/receipts`).send({ items: [{ po_item_id: po.items[0].id, received_qty: 1 }] })).status).toBe(400); // missing Idempotency-Key
    expect(await counts()).toEqual(c0);
  });

  it('prevents duplicate receipts (same Idempotency-Key replays, does not double stock)', async () => {
    const po = await createPo({ items: [['TL-SFT-003', 30]] });
    const k = key();
    const before = await stockOf('TL-SFT-003');
    const first = await receiveAll(po, 'warehouse', k);
    const second = await receiveAll(po, 'warehouse', k);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.data.replayed).toBe(true);
    expect(second.body.data.receipt.id).toBe(first.body.data.receipt.id);
    expect((await stockOf('TL-SFT-003')).quantity).toBe(before.quantity + 30);
  });

  it('handles concurrent duplicate submissions exactly once', async () => {
    const po = await createPo({ items: [['CH-CLN-002', 7]] });
    const k = key();
    const before = await stockOf('CH-CLN-002');
    const results = await Promise.all([receiveAll(po, 'warehouse', k), receiveAll(po, 'warehouse', k), receiveAll(po, 'warehouse', k)]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect((await stockOf('CH-CLN-002')).quantity).toBe(before.quantity + 7);
    expect((await one(pool, 'SELECT COUNT(*)::int n FROM goods_receipts WHERE po_id=$1', [po.id])).n).toBe(1);
  });

  it('rejects receipts against cancelled, draft or pending POs', async () => {
    const po = await createPo();
    await (await as('procurement')).post(`/api/v1/purchase-orders/${po.id}/cancel`).send({ reason: 'No longer required' }).expect(200);
    const r = await receiveAll(po);
    expect(r.status).toBe(422);
    expect(r.body.error.message).toMatch(/CANCELLED/);
    const pending = await createPo({ stage: 'pending' });
    expect((await receiveAll(pending)).status).toBe(422);
    // cannot cancel after receiving
    const recv = await createPo({ items: [['OF-PPR-001', 2]] });
    await receiveAll(recv);
    expect((await (await as('procurement')).post(`/api/v1/purchase-orders/${recv.id}/cancel`).send({ reason: 'Try cancel received' })).status).toBe(409);
  });
});

describe('Inventory & stock ledger', () => {
  it('stock adjustment creates ledger movement, valuation journal and audit entry', async () => {
    const w = await as('warehouse');
    const pid = await idOf('products', 'sku', 'OF-TNR-002');
    const before = await stockOf('OF-TNR-002');
    const r = await w.post('/api/v1/inventory/adjustments').send({ product_id: pid, warehouse_id: 1, direction: 'IN', quantity: 3, reason: 'Found during cycle count' });
    expect(r.status).toBe(201);
    expect(r.body.data.movement.movement_type).toBe('ADJUSTMENT');
    expect(r.body.data.journalEntryNo).toMatch(/^JE-/);
    expect((await stockOf('OF-TNR-002')).quantity).toBe(before.quantity + 3);
    const a = await one(pool, `SELECT * FROM audit_logs WHERE action='INVENTORY_ADJUSTED' ORDER BY id DESC LIMIT 1`);
    expect(a.metadata.reason).toBe('Found during cycle count');
  });

  it('protects against negative stock', async () => {
    const w = await as('warehouse');
    const pid = await idOf('products', 'sku', 'EL-CBL-003');
    const s = await stockOf('EL-CBL-003');
    const r = await w.post('/api/v1/inventory/adjustments').send({ product_id: pid, warehouse_id: 1, direction: 'OUT', quantity: s.quantity + 1, reason: 'Write-off attempt' });
    expect(r.status).toBe(422);
    expect(r.body.error.message).toMatch(/Insufficient stock/);
    expect((await stockOf('EL-CBL-003')).quantity).toBe(s.quantity);
  });

  it('requires a reason for adjustments', async () => {
    const r = await (await as('warehouse')).post('/api/v1/inventory/adjustments').send({ product_id: 1, warehouse_id: 1, direction: 'IN', quantity: 1, reason: '' });
    expect(r.status).toBe(400);
  });

  it('keeps the stock ledger append-only and consistent with inventory', async () => {
    await expect(pool.query('UPDATE stock_movements SET qty_in = 999 WHERE id = 1')).rejects.toThrow(/append-only/);
    await expect(pool.query('DELETE FROM audit_logs WHERE id = 1')).rejects.toThrow(/append-only/);
    const mismatches = await pool.query(`SELECT i.product_id FROM inventory i LEFT JOIN stock_movements m ON m.product_id=i.product_id AND m.warehouse_id=i.warehouse_id
      GROUP BY i.product_id, i.warehouse_id, i.quantity HAVING i.quantity <> COALESCE(SUM(m.qty_in - m.qty_out),0)`);
    expect(mismatches.rowCount).toBe(0);
  });

  it('DB check constraint blocks negative inventory even if the service is bypassed', async () => {
    await expect(pool.query('UPDATE inventory SET quantity = -1 WHERE product_id = 1 AND warehouse_id = 1')).rejects.toThrow(/check/i);
  });

  it('lists ledger with filters & pagination', async () => {
    const r = await (await as('warehouse')).get('/api/v1/inventory/ledger?type=ADJUSTMENT&pageSize=5');
    expect(r.status).toBe(200);
    expect(r.body.meta.pageSize).toBe(5);
    expect(r.body.data.every((m: any) => m.movement_type === 'ADJUSTMENT')).toBe(true);
  });
});
