import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { readFileSync, existsSync } from 'node:fs';
import { app, resetDb, as, createPo, receiveAll, key, pool, one } from './helpers.js';
import { runAllDiagnostics } from '../src/modules/incidents/diagnostics.js';
import { deliverNotification, enqueueNotification } from '../src/modules/integrations/notifications.js';
import { faults } from '../src/lib/faults.js';

beforeAll(async () => {
  await resetDb();
  // a received + invoiced PO so incident scenarios have data
  const po = await createPo({ items: [['RM-STL-001', 4]] });
  await receiveAll(po);
  await (await as('finance')).post('/api/v1/invoices/purchase').send({ purchase_order_id: po.id, vendor_invoice_no: 'SEED-INC-1' }).expect(201);
  const po2 = await createPo({ items: [['RM-STL-002', 4]] });
  await (await as('warehouse')).post(`/api/v1/purchase-orders/${po2.id}/receipts`).set('Idempotency-Key', key()).send({ items: [{ po_item_id: po2.items[0].id, received_qty: 2 }] }).expect(201);
});
afterAll(() => faults.failJournalPostingFor.clear());

describe('Incident simulation lab — regression tests', () => {
  it('lists scenarios (admin only)', async () => {
    const r = await (await as('admin')).get('/api/v1/incidents');
    expect(r.status).toBe(200);
    expect(r.body.data.map((s: any) => s.key)).toEqual(['ledger-imbalance', 'duplicate-invoice', 'stock-mismatch', 'failed-receipt', 'po-receipt-mismatch']);
  });

  it('ledger imbalance: inject → detected → recovered via suspense → healthy', async () => {
    const admin = await as('admin');
    const inj = await admin.post('/api/v1/incidents/ledger-imbalance/inject');
    expect(inj.body.data.diagnosisAfter).toHaveLength(1);
    expect(inj.body.data.diagnosisAfter[0].difference).toBe(50);
    const tb = await (await as('finance')).get('/api/v1/finance/trial-balance');
    expect(tb.body.data.balanced).toBe(false);
    const rec = await admin.post('/api/v1/incidents/ledger-imbalance/recover');
    expect(rec.body.data.diagnosisAfter).toHaveLength(0);
    expect((await (await as('finance')).get('/api/v1/finance/trial-balance')).body.data.balanced).toBe(true);
    // the balance trigger is re-enabled after injection
    const trg = await one(pool, `SELECT tgenabled FROM pg_trigger WHERE tgname='trg_journal_balance'`);
    expect(trg.tgenabled).toBe('O');
  });

  it('duplicate invoice: second posting is blocked by constraint, no extra payable', async () => {
    const before = await one(pool, `SELECT COUNT(*)::int n FROM invoices`);
    const r = await (await as('admin')).post('/api/v1/incidents/duplicate-invoice/inject');
    expect(r.body.data.result.blocked).toBe(true);
    expect(r.body.data.result.constraint).toBe('uq_vendor_invoice_no');
    expect((await one(pool, `SELECT COUNT(*)::int n FROM invoices`)).n).toBe(before.n);
  });

  it('stock mismatch: inventory drift vs ledger is detected and re-synced to the ledger', async () => {
    const admin = await as('admin');
    const inj = await admin.post('/api/v1/incidents/stock-mismatch/inject');
    expect(inj.body.data.diagnosisAfter[0].difference).toBe(7);
    const rec = await admin.post('/api/v1/incidents/stock-mismatch/recover');
    expect(rec.body.data.diagnosisAfter).toHaveLength(0);
  });

  it('failed receipt: injected fault rolls back fully; recovery retries exactly once', async () => {
    const admin = await as('admin');
    const inj = await admin.post('/api/v1/incidents/failed-receipt/inject');
    expect(inj.status).toBe(200);
    expect(inj.body.data.result.error).toMatch(/Injected fault/);
    expect(inj.body.data.result.rolledBack).toBe(true);
    const rec = await admin.post('/api/v1/incidents/failed-receipt/recover');
    expect(rec.body.data.result.duplicateRetryReplayed).toBe(true);
    expect(rec.body.data.result.po.receipts).toBe(inj.body.data.result.before.receipts + 1);
  });

  it('PO/receipt data mismatch: detected and recomputed from source receipts', async () => {
    const admin = await as('admin');
    const inj = await admin.post('/api/v1/incidents/po-receipt-mismatch/inject');
    expect(inj.body.data.diagnosisAfter.length).toBeGreaterThan(0);
    const rec = await admin.post('/api/v1/incidents/po-receipt-mismatch/recover');
    expect(rec.body.data.diagnosisAfter).toHaveLength(0);
    expect((await runAllDiagnostics(pool)).healthy).toBe(true);
  });
});

describe('Integrations', () => {
  it('product CSV import is all-or-nothing with row-level errors', async () => {
    const proc = await as('procurement');
    const bad = 'sku,name,category,purchase_price,selling_price\nNEW-001,Valid Item,Imports,10,15\nbad sku,X,Imports,-1,2\n';
    const r1 = await proc.post('/api/v1/products/import').set('content-type', 'text/csv').send(bad);
    expect(r1.status).toBe(400);
    expect(r1.body.error.details[0].row).toBe(3);
    expect(await one(pool, `SELECT * FROM products WHERE sku='NEW-001'`)).toBeUndefined();
    const good = 'sku,name,category,purchase_price,selling_price,tax_rate,reorder_level\nNEW-001,"Valve, brass 1/2""",Imports,10,15,18,5\nRM-STL-001,Mild Steel Sheet 2mm (renamed),Raw Materials,2850,3600,18,40\n';
    const r2 = await proc.post('/api/v1/products/import').set('content-type', 'text/csv').send(good);
    expect(r2.status).toBe(201);
    expect(r2.body.data).toEqual({ created: 1, updated: 1 });
    expect((await one(pool, `SELECT name FROM products WHERE sku='NEW-001'`)).name).toBe('Valve, brass 1/2"');
  });

  it('email outbox: delivers to log, fails on bounce, admin can retry with corrected address', async () => {
    await enqueueNotification(pool, { event: 'TEST', recipient: 'ok@example.com', subject: 'Hello', body: 'World', dedupeKey: 'test-ok' });
    await enqueueNotification(pool, { event: 'TEST', recipient: 'ok@example.com', subject: 'Hello', body: 'World', dedupeKey: 'test-ok' }); // deduped
    await enqueueNotification(pool, { event: 'TEST', recipient: 'x@bounce.example', subject: 'Hi', body: 'There', dedupeKey: 'test-bounce' });
    expect((await one(pool, `SELECT COUNT(*)::int n FROM notifications WHERE dedupe_key='test-ok'`)).n).toBe(1);
    const okId = (await one(pool, `SELECT id FROM notifications WHERE dedupe_key='test-ok'`)).id;
    expect(await deliverNotification(okId)).toBe('SENT');
    expect(await deliverNotification(okId)).toBe('ALREADY_SENT');
    expect(existsSync(process.env.EMAIL_LOG_FILE!)).toBe(true);
    expect(readFileSync(process.env.EMAIL_LOG_FILE!, 'utf8')).toContain('ok@example.com');
    const badId = (await one(pool, `SELECT id FROM notifications WHERE dedupe_key='test-bounce'`)).id;
    await expect(deliverNotification(badId, true)).rejects.toThrow(/550/);
    expect((await one(pool, 'SELECT status FROM notifications WHERE id=$1', [badId])).status).toBe('FAILED');
    const admin = await as('admin');
    const retry = await admin.post(`/api/v1/integrations/notifications/${badId}/retry`).send({ recipient: 'fixed@example.com' });
    expect(retry.status).toBe(200);
    expect(retry.body.data.status).toBe('QUEUED');
    expect(await deliverNotification(badId)).toBe('SENT');
    expect((await admin.post(`/api/v1/integrations/notifications/${okId}/retry`).send({})).status).toBe(422);
  });

  it('document storage: upload, dedupe by hash, reject bad types, download', async () => {
    const t = (await request(app).post('/api/v1/auth/login').send({ email: 'finance@enterprisex.local', password: 'Password@123' })).body.data.accessToken;
    const up = () => request(app).post('/api/v1/integrations/documents').set('Authorization', `Bearer ${t}`)
      .field('entity_type', 'INVOICE').field('entity_id', '1').attach('file', Buffer.from('%PDF-1.4 synthetic'), { filename: 'inv.pdf', contentType: 'application/pdf' });
    const a = await up();
    expect(a.status).toBe(201);
    const b = await up();
    expect(b.body.data.duplicate).toBe(true);
    const bad = await request(app).post('/api/v1/integrations/documents').set('Authorization', `Bearer ${t}`)
      .field('entity_type', 'INVOICE').field('entity_id', '1').attach('file', Buffer.from('MZ'), { filename: 'x.exe', contentType: 'application/x-msdownload' });
    expect(bad.status).toBe(400);
    const dl = await request(app).get(`/api/v1/integrations/documents/${a.body.data.id}/download`).set('Authorization', `Bearer ${t}`);
    expect(dl.status).toBe(200);
  });
});

describe('API conventions', () => {
  it('health, readiness, metrics', async () => {
    expect((await request(app).get('/health')).body.status).toBe('ok');
    expect((await request(app).get('/ready')).body.database).toBe('up');
    expect((await request(app).get('/metrics')).body).toHaveProperty('requests');
  });

  it('consistent error shape with request id; unknown route 404; malformed JSON 400', async () => {
    const r = await request(app).get('/api/v1/nope').set('x-request-id', 'test-req-12345');
    expect(r.status).toBe(401); // auth runs before routing inside /api/v1
    expect(r.body).toMatchObject({ success: false, error: { code: 'UNAUTHORIZED' }, requestId: 'test-req-12345' });
    expect(r.headers['x-request-id']).toBe('test-req-12345');
    expect((await request(app).get('/totally-unknown')).status).toBe(404);
    const bad = await request(app).post('/api/v1/auth/login').set('content-type', 'application/json').send('{"email":');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('pagination + search + filter on list endpoints', async () => {
    const proc = await as('procurement');
    const r = await proc.get('/api/v1/vendors?search=steel&pageSize=2&page=1');
    expect(r.body.meta).toMatchObject({ page: 1, pageSize: 2 });
    expect(r.body.data.every((v: any) => /steel/i.test(v.name + v.code + (v.contact_person ?? '')))).toBe(true);
    expect((await proc.get('/api/v1/vendors?pageSize=1000')).status).toBe(400);
    const inactive = await proc.get('/api/v1/vendors?status=INACTIVE');
    expect(inactive.body.data.every((v: any) => v.status === 'INACTIVE')).toBe(true);
  });

  it('dashboard aggregates come from the database', async () => {
    const r = await (await as('admin')).get('/api/v1/dashboard');
    expect(r.status).toBe(200);
    const db = await one(pool, `SELECT COALESCE(SUM(i.quantity*p.purchase_price),0) v FROM inventory i JOIN products p ON p.id=i.product_id`);
    expect(r.body.data.kpis.inventory_value).toBe(db.v);
    expect(r.body.data.salesTrend).toHaveLength(6);
  });
});
