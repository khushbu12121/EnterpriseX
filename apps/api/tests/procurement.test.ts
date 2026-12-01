import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Server } from 'node:http';
import { resetDb, as, createPo, idOf, listen, pool, one } from './helpers.js';

let server: Server;
beforeAll(async () => {
  await resetDb();
  const l = await listen();
  server = l.server;
  process.env.VENDOR_API_URL = `${l.url}/mock/vendor-api`;
  process.env.VENDOR_API_TIMEOUT_MS = '400';
});
afterAll(() => server?.close());

describe('Purchase orders', () => {
  it('creates a draft PO with server-computed line totals and tax', async () => {
    const po = await createPo({ items: [['RM-STL-001', 10, 2800], ['PK-BOX-001', 100]], stage: 'draft' });
    expect(po.status).toBe('DRAFT');
    expect(po.po_number).toMatch(/^PO-\d{4}-\d{5}$/);
    // 10×2800 = 28000 @18% = 5040 ; 100×42 = 4200 @12% = 504
    expect(po.subtotal).toBe(32200);
    expect(po.tax_total).toBe(5544);
    expect(po.total).toBe(37744);
    const audit = await one(pool, `SELECT * FROM audit_logs WHERE action='PO_CREATED' AND entity_id=$1`, [String(po.id)]);
    expect(audit).toBeTruthy();
  });

  it('validates input: empty items, negative qty, duplicate products, inactive vendor', async () => {
    const proc = await as('procurement');
    const base = { vendor_id: await idOf('vendors', 'code', 'VEN-001'), warehouse_id: 1, department_id: 1 };
    expect((await proc.post('/api/v1/purchase-orders').send({ ...base, items: [] })).status).toBe(400);
    expect((await proc.post('/api/v1/purchase-orders').send({ ...base, items: [{ product_id: 1, quantity: -5 }] })).status).toBe(400);
    expect((await proc.post('/api/v1/purchase-orders').send({ ...base, items: [{ product_id: 1, quantity: 1 }, { product_id: 1, quantity: 2 }] })).status).toBe(400);
    const inactive = await proc.post('/api/v1/purchase-orders').send({ ...base, vendor_id: await idOf('vendors', 'code', 'VEN-008'), items: [{ product_id: 1, quantity: 1 }] });
    expect(inactive.status).toBe(422);
    expect(inactive.body.error.message).toMatch(/inactive vendor/);
  });

  it('submits and approves, recording approval history with approver + timestamp', async () => {
    const po = await createPo({ stage: 'approved' });
    expect(po.status).toBe('APPROVED');
    expect(po.approved_by_name).toBe('Meera Kapoor');
    expect(po.approvals.map((a: any) => a.action)).toEqual(['SUBMITTED', 'APPROVED']);
    expect(po.approvals[1].created_at).toBeTruthy();
    const notif = await one(pool, `SELECT * FROM notifications WHERE event_type='PO_APPROVED' AND dedupe_key=$1`, [`po-approved-${po.id}`]);
    expect(notif.recipient).toBe('procurement@enterprisex.local');
  });

  it('rejects with a mandatory reason; rejected PO can be revised back to draft', async () => {
    const po = await createPo({ stage: 'pending' });
    const mgr = await as('manager');
    expect((await mgr.post(`/api/v1/purchase-orders/${po.id}/reject`).send({})).status).toBe(400);
    const r = await mgr.post(`/api/v1/purchase-orders/${po.id}/reject`).send({ reason: 'Budget exceeded for this quarter' });
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe('REJECTED');
    expect(r.body.data.rejection_reason).toBe('Budget exceeded for this quarter');
    // Invalid transition: approving a rejected PO
    const bad = await mgr.post(`/api/v1/purchase-orders/${po.id}/approve`).send({});
    expect(bad.status).toBe(409);
    expect(bad.body.error.code).toBe('INVALID_STATE_TRANSITION');
    // revise -> DRAFT
    const proc = await as('procurement');
    const rev = await proc.put(`/api/v1/purchase-orders/${po.id}`).send({ vendor_id: po.vendor_id, warehouse_id: po.warehouse_id, items: [{ product_id: po.items[0].product_id, quantity: 3 }] });
    expect(rev.status).toBe(200);
    expect(rev.body.data.status).toBe('DRAFT');
    expect(rev.body.data.rejection_reason).toBeNull();
  });

  it('blocks invalid transitions: approve a draft, approve twice, edit an approved PO', async () => {
    const draft = await createPo({ stage: 'draft' });
    const mgr = await as('manager');
    expect((await mgr.post(`/api/v1/purchase-orders/${draft.id}/approve`).send({})).status).toBe(409);
    const approved = await createPo();
    expect((await mgr.post(`/api/v1/purchase-orders/${approved.id}/approve`).send({})).status).toBe(409);
    const proc = await as('procurement');
    expect((await proc.put(`/api/v1/purchase-orders/${approved.id}`).send({ vendor_id: approved.vendor_id, warehouse_id: 1, items: [{ product_id: 1, quantity: 1 }] })).status).toBe(409);
    expect((await proc.post(`/api/v1/purchase-orders/${approved.id}/submit`)).status).toBe(409);
  });

  it('handles concurrent approvals of the same PO exactly once', async () => {
    const po = await createPo({ stage: 'pending' });
    const mgr = await as('manager');
    const admin = await as('admin');
    const [a, b] = await Promise.all([mgr.post(`/api/v1/purchase-orders/${po.id}/approve`).send({}), admin.post(`/api/v1/purchase-orders/${po.id}/approve`).send({})]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const n = await one(pool, `SELECT COUNT(*)::int n FROM approvals WHERE entity_id=$1 AND action='APPROVED'`, [po.id]);
    expect(n.n).toBe(1);
  });

  it('cancels a PO without receipts', async () => {
    const po = await createPo();
    const r = await (await as('procurement')).post(`/api/v1/purchase-orders/${po.id}/cancel`).send({ reason: 'Vendor cannot deliver' });
    expect(r.body.data.status).toBe('CANCELLED');
  });
});

describe('Vendor API integration (mock, timeout + retry + idempotency)', () => {
  it('sends an approved PO and marks it ORDERED; re-send is idempotent', async () => {
    const po = await createPo();
    const proc = await as('procurement');
    const r = await proc.post(`/api/v1/purchase-orders/${po.id}/send`);
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe('ORDERED');
    expect(r.body.data.vendor_ack_ref).toMatch(/^ACK-/);
    const again = await proc.post(`/api/v1/purchase-orders/${po.id}/send`);
    expect(again.body.data.vendor_ack_ref).toBe(r.body.data.vendor_ack_ref);
  });

  it('retries transient vendor failures (FLAKY vendor: 503, 503, 201)', async () => {
    const po = await createPo({ vendor: 'VEN-FLAKY' });
    const r = await (await as('procurement')).post(`/api/v1/purchase-orders/${po.id}/send`);
    expect(r.status).toBe(200);
    const logs = await pool.query(`SELECT status FROM integration_logs WHERE reference_id=$1 ORDER BY id`, [po.id]);
    expect(logs.rows.map((x) => x.status)).toEqual(['RETRY', 'RETRY', 'SUCCESS']);
  });

  it('fails safely when the vendor API is down; PO stays APPROVED', async () => {
    await pool.query(`INSERT INTO vendors (code, name, email) VALUES ('VEN-DOWN','Down Vendor','x@down.example')`);
    const po = await createPo({ vendor: 'VEN-DOWN' });
    const r = await (await as('procurement')).post(`/api/v1/purchase-orders/${po.id}/send`);
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('VENDOR_API_UNAVAILABLE');
    expect((await one(pool, 'SELECT status FROM purchase_orders WHERE id=$1', [po.id])).status).toBe('APPROVED');
  });

  it('times out slow vendor calls', async () => {
    await pool.query(`INSERT INTO vendors (code, name, email) VALUES ('VEN-SLOW','Slow Vendor','x@slow.example')`);
    const po = await createPo({ vendor: 'VEN-SLOW' });
    const r = await (await as('procurement')).post(`/api/v1/purchase-orders/${po.id}/send`);
    expect(r.status).toBe(503);
    expect(r.body.error.message).toMatch(/Timeout/);
  }, 20_000);
});
