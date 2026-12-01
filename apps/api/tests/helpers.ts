import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/app.js';
import { pool, one } from '../src/db.js';
import { seedReference, DEMO_PASSWORD } from '../src/seed.js';

export const app = createApp();
export { pool, one };

export async function resetDb() {
  await seedReference(true);
}

const tokenCache = new Map<string, string>();
export async function token(who: 'admin' | 'procurement' | 'warehouse' | 'warehouse.delhi' | 'sales' | 'finance' | 'manager' | 'manager.it') {
  if (tokenCache.has(who)) return tokenCache.get(who)!;
  const r = await request(app).post('/api/v1/auth/login').send({ email: `${who}@enterprisex.local`, password: DEMO_PASSWORD });
  if (r.status !== 200) throw new Error(`login failed for ${who}: ${r.status}`);
  tokenCache.set(who, r.body.data.accessToken);
  return r.body.data.accessToken as string;
}
export function clearTokens() { tokenCache.clear(); }

export const as = async (who: Parameters<typeof token>[0]) => {
  const t = await token(who);
  const wrap = (m: 'get' | 'post' | 'put' | 'patch' | 'delete') => (url: string) => request(app)[m](url).set('Authorization', `Bearer ${t}`);
  return { get: wrap('get'), post: wrap('post'), put: wrap('put'), patch: wrap('patch'), delete: wrap('delete') };
};

export const idOf = async (table: string, col: string, val: string): Promise<number> => (await one(pool, `SELECT id FROM ${table} WHERE ${col}=$1`, [val])).id;
export const key = () => randomUUID();

export async function stockOf(sku: string, whCode = 'WH-MUM') {
  const r = await one(pool, `SELECT i.quantity, i.reserved FROM inventory i JOIN products p ON p.id=i.product_id JOIN warehouses w ON w.id=i.warehouse_id WHERE p.sku=$1 AND w.code=$2`, [sku, whCode]);
  return r ?? { quantity: 0, reserved: 0 };
}

export async function ledgerBalance(sku: string, whCode = 'WH-MUM') {
  const r = await one(pool, `SELECT COALESCE(SUM(qty_in - qty_out),0)::int AS q FROM stock_movements m JOIN products p ON p.id=m.product_id JOIN warehouses w ON w.id=m.warehouse_id WHERE p.sku=$1 AND w.code=$2`, [sku, whCode]);
  return r.q as number;
}

export async function counts() {
  return one(pool, `SELECT (SELECT COUNT(*) FROM stock_movements)::int mv, (SELECT COUNT(*) FROM journal_entries)::int je, (SELECT COUNT(*) FROM goods_receipts)::int grn,
    (SELECT COUNT(*) FROM payments)::int pay, (SELECT COUNT(*) FROM invoices)::int inv`);
}

/** Create a PO (procurement), optionally driving it to a later stage. */
export async function createPo(opts: { items?: [string, number, number?][]; vendor?: string; wh?: string; dept?: string; stage?: 'draft' | 'pending' | 'approved' } = {}) {
  const proc = await as('procurement');
  const items = await Promise.all((opts.items ?? [['RM-STL-001', 10], ['EL-SEN-002', 5]]).map(async ([sku, q, price]) => ({ product_id: await idOf('products', 'sku', sku), quantity: q, ...(price !== undefined ? { unit_price: price } : {}) })));
  const r = await proc.post('/api/v1/purchase-orders').send({
    vendor_id: await idOf('vendors', 'code', opts.vendor ?? 'VEN-001'),
    warehouse_id: await idOf('warehouses', 'code', opts.wh ?? 'WH-MUM'),
    department_id: await idOf('departments', 'code', opts.dept ?? 'OPS'),
    items,
  });
  if (r.status !== 201) throw new Error(`create PO failed ${r.status} ${JSON.stringify(r.body)}`);
  let po = r.body.data;
  const stage = opts.stage ?? 'approved';
  if (stage === 'draft') return po;
  await proc.post(`/api/v1/purchase-orders/${po.id}/submit`).expect(200);
  if (stage === 'pending') return (await proc.get(`/api/v1/purchase-orders/${po.id}`)).body.data;
  const mgr = await as(opts.dept === 'IT' ? 'manager.it' : 'manager');
  const a = await mgr.post(`/api/v1/purchase-orders/${po.id}/approve`).send({});
  if (a.status !== 200) throw new Error(`approve failed ${a.status} ${JSON.stringify(a.body)}`);
  po = a.body.data;
  return po;
}

export async function receiveAll(po: any, who: Parameters<typeof token>[0] = 'warehouse', k = key()) {
  const w = await as(who);
  return w.post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', k)
    .send({ items: po.items.map((i: any) => ({ po_item_id: i.id, received_qty: i.quantity - i.received_qty, damaged_qty: 0 })) });
}

export async function createSo(items: [string, number][] = [['RM-STL-001', 5]], wh = 'WH-MUM', customer = 'CUS-001') {
  const s = await as('sales');
  return s.post('/api/v1/sales-orders').send({
    customer_id: await idOf('customers', 'code', customer),
    warehouse_id: await idOf('warehouses', 'code', wh),
    items: await Promise.all(items.map(async ([sku, q]) => ({ product_id: await idOf('products', 'sku', sku), quantity: q }))),
  });
}

export async function listen(): Promise<{ server: Server; url: string }> {
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
