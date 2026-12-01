import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app, resetDb, as, createPo, idOf, key, pool, one } from './helpers.js';
import { config } from '../src/config.js';

beforeAll(resetDb);

describe('Authentication', () => {
  it('logs in with valid credentials and returns tokens + permissions', async () => {
    const r = await request(app).post('/api/v1/auth/login').send({ email: 'finance@enterprisex.local', password: 'Password@123' });
    expect(r.status).toBe(200);
    expect(r.body.data.accessToken).toBeTruthy();
    expect(r.body.data.refreshToken).toBeTruthy();
    expect(r.body.data.user.role).toBe('FINANCE_OFFICER');
    expect(r.body.data.user.permissions).toContain('payment:create');
    expect(r.body.data.user).not.toHaveProperty('password_hash');
    const audit = await one(pool, `SELECT * FROM audit_logs WHERE action='LOGIN' ORDER BY id DESC LIMIT 1`);
    expect(audit.user_id).toBeTruthy();
  });

  it('rejects invalid credentials with 401 and a generic message', async () => {
    const r = await request(app).post('/api/v1/auth/login').send({ email: 'finance@enterprisex.local', password: 'wrong-password' });
    expect(r.status).toBe(401);
    expect(r.body.error.message).toBe('Invalid email or password');
    const u = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@enterprisex.local', password: 'x' });
    expect(u.status).toBe(401);
  });

  it('rejects invalid login payload with 400', async () => {
    const r = await request(app).post('/api/v1/auth/login').send({ email: 'not-an-email' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects requests without / with bad / with expired tokens', async () => {
    expect((await request(app).get('/api/v1/vendors')).status).toBe(401);
    expect((await request(app).get('/api/v1/vendors').set('Authorization', 'Bearer garbage')).status).toBe(401);
    const expired = jwt.sign({ sub: '1', typ: 'access' }, config.jwtSecret, { issuer: 'enterprisex', expiresIn: -10 });
    const r = await request(app).get('/api/v1/vendors').set('Authorization', `Bearer ${expired}`);
    expect(r.status).toBe(401);
    expect(r.body.error.message).toMatch(/expired/i);
    const forged = jwt.sign({ sub: '1', typ: 'access' }, 'some-other-secret', { issuer: 'enterprisex' });
    expect((await request(app).get('/api/v1/vendors').set('Authorization', `Bearer ${forged}`)).status).toBe(401);
  });

  it('rotates refresh tokens and rejects reuse; logout revokes', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'sales@enterprisex.local', password: 'Password@123' });
    const rt = login.body.data.refreshToken;
    const r1 = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: rt });
    expect(r1.status).toBe(200);
    const reuse = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: rt });
    expect(reuse.status).toBe(401);
    const rt2 = r1.body.data.refreshToken;
    await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${r1.body.data.accessToken}`).send({ refreshToken: rt2 }).expect(200);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken: rt2 })).status).toBe(401);
  });

  it('blocks deactivated users even with a valid token', async () => {
    const t = (await request(app).post('/api/v1/auth/login').send({ email: 'warehouse.delhi@enterprisex.local', password: 'Password@123' })).body.data.accessToken;
    await pool.query(`UPDATE users SET is_active=false WHERE email='warehouse.delhi@enterprisex.local'`);
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${t}`)).status).toBe(401);
    await pool.query(`UPDATE users SET is_active=true WHERE email='warehouse.delhi@enterprisex.local'`);
  });
});

describe('Role-based & resource-level authorization (server-side)', () => {
  it('allows procurement to create POs but forbids sales users', async () => {
    const po = await createPo({ stage: 'draft' });
    expect(po.status).toBe('DRAFT');
    const sales = await as('sales');
    const r = await sales.post('/api/v1/purchase-orders').send({ vendor_id: 1, warehouse_id: 1, department_id: 1, items: [{ product_id: 1, quantity: 1 }] });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('FORBIDDEN');
  });

  it('forbids warehouse operators from approving and finance from adjusting stock', async () => {
    const po = await createPo({ stage: 'pending' });
    expect((await (await as('warehouse')).post(`/api/v1/purchase-orders/${po.id}/approve`).send({})).status).toBe(403);
    const fin = await as('finance');
    expect((await fin.post('/api/v1/inventory/adjustments').send({ product_id: 1, warehouse_id: 1, direction: 'IN', quantity: 1, reason: 'test reason' })).status).toBe(403);
    expect((await (await as('sales')).get('/api/v1/audit-logs')).status).toBe(403);
    expect((await (await as('manager')).get('/api/v1/incidents')).status).toBe(403);
  });

  it('enforces manager approval limit', async () => {
    // 200 × 2850 = 570,000 + 18% tax > 500,000 limit of OPS manager
    const po = await createPo({ items: [['RM-STL-001', 200]], stage: 'pending' });
    const r = await (await as('manager')).post(`/api/v1/purchase-orders/${po.id}/approve`).send({});
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/approval limit/);
    const ok = await (await as('admin')).post(`/api/v1/purchase-orders/${po.id}/approve`).send({});
    expect(ok.status).toBe(200);
  });

  it('enforces department scoping for approvers', async () => {
    const po = await createPo({ stage: 'pending', dept: 'OPS' });
    const r = await (await as('manager.it')).post(`/api/v1/purchase-orders/${po.id}/approve`).send({});
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/own department/);
  });

  it('enforces segregation of duties (cannot approve own PO)', async () => {
    const admin = await as('admin');
    const r = await admin.post('/api/v1/purchase-orders').send({ vendor_id: await idOf('vendors', 'code', 'VEN-002'), warehouse_id: 1, department_id: 1, items: [{ product_id: 1, quantity: 1 }] });
    await admin.post(`/api/v1/purchase-orders/${r.body.data.id}/submit`).expect(200);
    const a = await admin.post(`/api/v1/purchase-orders/${r.body.data.id}/approve`).send({});
    expect(a.status).toBe(403);
    expect(a.body.error.message).toMatch(/Segregation/);
  });

  it('restricts warehouse operators to their own warehouse', async () => {
    const po = await createPo({ wh: 'WH-DEL' });
    const r = await (await as('warehouse')).post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', key())
      .send({ items: [{ po_item_id: po.items[0].id, received_qty: 1 }] });
    expect(r.status).toBe(403);
    const ok = await (await as('warehouse.delhi')).post(`/api/v1/purchase-orders/${po.id}/receipts`).set('Idempotency-Key', key())
      .send({ items: [{ po_item_id: po.items[0].id, received_qty: 1 }] });
    expect(ok.status).toBe(201);
  });
});
