/**
 * Synthetic seed data. Master data is inserted directly; all business documents
 * (POs, approvals, receipts, sales orders, invoices, payments) are created THROUGH THE REAL API
 * so stock ledger, journals and audit trail are consistent with production behaviour.
 * All names, emails and tax IDs are fictitious.
 */
import bcrypt from 'bcryptjs';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { pool, one, withTransaction } from './db.js';
import { migrate } from './migrate.js';
import { PERMISSIONS, ROLES } from './modules/auth/rbac.js';
import { DEFAULT_ACCOUNTS, ACC } from './modules/finance/accounts.js';
import { postStockMovement } from './modules/inventory/stock.js';
import { postJournal } from './modules/finance/posting.js';
import { round2 } from './lib/money.js';

export const DEMO_PASSWORD = 'Password@123';

export const DEMO_USERS = [
  { email: 'admin@enterprisex.local', name: 'Aarav Mehta', role: 'ADMIN', dept: 'ADM', wh: null, limit: 100_000_000 },
  { email: 'procurement@enterprisex.local', name: 'Priya Nair', role: 'PROCUREMENT_OFFICER', dept: 'OPS', wh: null, limit: 0 },
  { email: 'warehouse@enterprisex.local', name: 'Rohan Das', role: 'WAREHOUSE_OPERATOR', dept: 'OPS', wh: 'WH-MUM', limit: 0 },
  { email: 'warehouse.delhi@enterprisex.local', name: 'Kabir Singh', role: 'WAREHOUSE_OPERATOR', dept: 'OPS', wh: 'WH-DEL', limit: 0 },
  { email: 'sales@enterprisex.local', name: 'Ananya Iyer', role: 'SALES_USER', dept: 'SAL', wh: null, limit: 0 },
  { email: 'finance@enterprisex.local', name: 'Vikram Rao', role: 'FINANCE_OFFICER', dept: 'FIN', wh: null, limit: 0 },
  { email: 'manager@enterprisex.local', name: 'Meera Kapoor', role: 'DEPARTMENT_MANAGER', dept: 'OPS', wh: null, limit: 500_000 },
  { email: 'manager.it@enterprisex.local', name: 'Arjun Bose', role: 'DEPARTMENT_MANAGER', dept: 'IT', wh: null, limit: 200_000 },
];

const isoDaysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };

export async function seedReference(reset = false) {
  await migrate(() => undefined);
  const existing = await one(pool, 'SELECT COUNT(*)::int AS n FROM users');
  if (existing.n > 0 && !reset) return false;
  await withTransaction(async (c) => {
    if (reset) {
      await c.query(`ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_append_only`);
      await c.query(`ALTER TABLE stock_movements DISABLE TRIGGER trg_stock_ledger_append_only`);
      await c.query(`TRUNCATE integration_logs, documents, notifications, audit_logs, payments, invoice_items, invoices, sales_order_items, sales_orders,
        goods_receipt_items, goods_receipts, approvals, purchase_order_items, purchase_orders, journal_lines, journal_entries, accounts, financial_periods,
        stock_movements, inventory, products, categories, customers, vendors, refresh_tokens, users, warehouses, departments, role_permissions, permissions, roles RESTART IDENTITY CASCADE`);
      await c.query(`ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_append_only`);
      await c.query(`ALTER TABLE stock_movements ENABLE TRIGGER trg_stock_ledger_append_only`);
      for (const s of ['seq_po', 'seq_grn', 'seq_so', 'seq_inv_sales', 'seq_inv_purchase', 'seq_payment', 'seq_journal']) await c.query(`ALTER SEQUENCE ${s} RESTART WITH 1001`);
    }
    for (const [code, r] of Object.entries(ROLES)) await c.query('INSERT INTO roles (code, name, description) VALUES ($1,$2,$3)', [code, r.name, r.description]);
    for (const [code, desc] of Object.entries(PERMISSIONS)) await c.query('INSERT INTO permissions (code, module, description) VALUES ($1,$2,$3)', [code, code.split(':')[0], desc]);
    for (const [code, r] of Object.entries(ROLES)) for (const p of r.permissions) await c.query('INSERT INTO role_permissions VALUES ($1,$2)', [code, p]);
    for (const [code, name] of [['OPS', 'Operations'], ['IT', 'Information Technology'], ['FIN', 'Finance'], ['SAL', 'Sales'], ['ADM', 'Administration']]) {
      await c.query('INSERT INTO departments (code, name) VALUES ($1,$2)', [code, name]);
    }
    await c.query(`INSERT INTO warehouses (code, name, location) VALUES ('WH-MUM','Mumbai Central Warehouse','Bhiwandi, Maharashtra'),('WH-DEL','Delhi North Warehouse','Narela, Delhi')`);
    const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
    for (const u of DEMO_USERS) {
      await c.query(
        `INSERT INTO users (email, password_hash, full_name, role_code, department_id, warehouse_id, approval_limit)
         VALUES ($1,$2,$3,$4,(SELECT id FROM departments WHERE code=$5),(SELECT id FROM warehouses WHERE code=$6),$7)`,
        [u.email, hash, u.name, u.role, u.dept, u.wh, u.limit]);
    }
    for (const a of DEFAULT_ACCOUNTS) await c.query('INSERT INTO accounts (code, name, type, is_system) VALUES ($1,$2,$3,true)', [a.code, a.name, a.type]);
    // Monthly periods: 12 months back to 6 months ahead. The oldest is CLOSED to demonstrate period locking.
    await c.query(`INSERT INTO financial_periods (name, start_date, end_date, status)
      SELECT to_char(m,'Mon YYYY'), m::date, (m + interval '1 month - 1 day')::date, CASE WHEN m < date_trunc('month', CURRENT_DATE) - interval '11 months' THEN 'CLOSED' ELSE 'OPEN' END
      FROM generate_series(date_trunc('month', CURRENT_DATE) - interval '12 months', date_trunc('month', CURRENT_DATE) + interval '6 months', interval '1 month') m`);

    const vendors = [
      ['VEN-001', 'Shakti Steel Components Pvt Ltd', 'Ramesh Kulkarni', 'orders@shaktisteel.example', '+91 22 4000 1001', 'MIDC Andheri, Mumbai', '27AABCS1234F1Z5', 30],
      ['VEN-002', 'Nimbus Electronics Supply', 'Fatima Sheikh', 'sales@nimbuselec.example', '+91 80 4000 1002', 'Electronic City, Bengaluru', '29AACCN5678G1Z2', 45],
      ['VEN-003', 'GreenLeaf Packaging Co', 'Joseph Mathew', 'hello@greenleafpack.example', '+91 44 4000 1003', 'Ambattur, Chennai', '33AADCG9012H1Z8', 30],
      ['VEN-004', 'Orbit Office Solutions', 'Neha Joshi', 'b2b@orbitoffice.example', '+91 20 4000 1004', 'Hinjewadi, Pune', '27AAECO3456J1Z1', 15],
      ['VEN-005', 'Vertex Industrial Tools', 'Harpreet Gill', 'supply@vertextools.example', '+91 161 400 1005', 'Focal Point, Ludhiana', '03AAFCV7890K1Z4', 60],
      ['VEN-006', 'Coastal Chemicals Ltd', 'Sanjay Pillai', 'ap@coastalchem.example', '+91 484 400 1006', 'Kakkanad, Kochi', '32AAGCC2345L1Z7', 30],
      ['VEN-FLAKY', 'Flaky Freight Traders (sandbox: unstable API)', 'Test Contact', 'ops@flakyfreight.example', '+91 11 4000 1007', 'Okhla, New Delhi', '07AAHCF6789M1Z3', 30],
      ['VEN-008', 'Legacy Paper Mills (inactive)', 'Old Contact', 'info@legacypaper.example', '+91 33 4000 1008', 'Howrah, Kolkata', '19AAICL0123N1Z6', 30],
    ];
    for (const v of vendors) await c.query(`INSERT INTO vendors (code, name, contact_person, email, phone, address, tax_id, payment_terms_days) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, v);
    await c.query(`UPDATE vendors SET status='INACTIVE' WHERE code='VEN-008'`);

    const customers = [
      ['CUS-001', 'Apex Retail Ventures', 'accounts@apexretail.example', '+91 22 5000 2001', 'Lower Parel, Mumbai', '27AABCA1111A1Z1', 30],
      ['CUS-002', 'BlueRiver Hospitality', 'finance@blueriver.example', '+91 832 500 2002', 'Panaji, Goa', '30AABCB2222B1Z2', 30],
      ['CUS-003', 'Citadel Engineering Works', 'ap@citadeleng.example', '+91 79 5000 2003', 'Sanand, Ahmedabad', '24AABCC3333C1Z3', 45],
      ['CUS-004', 'Delta Healthcare Supplies', 'payables@deltahealth.example', '+91 40 5000 2004', 'Gachibowli, Hyderabad', '36AABCD4444D1Z4', 30],
      ['CUS-005', 'Evergreen Schools Trust', 'office@evergreen.example', '+91 141 500 2005', 'Malviya Nagar, Jaipur', '08AABCE5555E1Z5', 15],
      ['CUS-006', 'Northwind Traders (sandbox: bouncing email)', 'accounts@bounce.example', '+91 172 500 2006', 'Sector 17, Chandigarh', '04AABCN6666F1Z6', 30],
    ];
    for (const cu of customers) await c.query(`INSERT INTO customers (code, name, email, phone, address, tax_id, payment_terms_days) VALUES ($1,$2,$3,$4,$5,$6,$7)`, cu);

    for (const cat of ['Raw Materials', 'Electronics', 'Packaging', 'Office Supplies', 'Tools & Equipment', 'Chemicals']) await c.query('INSERT INTO categories (name) VALUES ($1)', [cat]);
    const products: [string, string, string, string, number, number, number, number, string][] = [
      ['RM-STL-001', 'Mild Steel Sheet 2mm (1220×2440)', 'Raw Materials', 'SHT', 2850, 3600, 18, 40, 'Cold rolled mild steel sheet'],
      ['RM-STL-002', 'Stainless Steel Rod 12mm', 'Raw Materials', 'PC', 640, 820, 18, 100, 'SS304 rod, 3m length'],
      ['RM-ALU-003', 'Aluminium Extrusion Profile 40×40', 'Raw Materials', 'PC', 1120, 1450, 18, 60, 'T-slot profile, 2m'],
      ['EL-PCB-001', 'Controller PCB Assembly v2', 'Electronics', 'EA', 1890, 2650, 18, 30, 'Main controller board'],
      ['EL-SEN-002', 'Industrial Temperature Sensor', 'Electronics', 'EA', 780, 1150, 18, 50, 'PT100, -50 to 400°C'],
      ['EL-CBL-003', 'Shielded Control Cable 4-core (100m)', 'Electronics', 'RL', 4200, 5400, 18, 10, 'Copper, PVC sheathed'],
      ['EL-PSU-004', '24V DC Power Supply 10A', 'Electronics', 'EA', 1350, 1890, 18, 25, 'DIN rail mount'],
      ['PK-BOX-001', 'Corrugated Box 5-ply (Large)', 'Packaging', 'EA', 42, 65, 12, 800, '600×400×400 mm'],
      ['PK-WRP-002', 'Stretch Wrap Film 500mm', 'Packaging', 'RL', 380, 520, 18, 60, '23 micron'],
      ['PK-PLT-003', 'Wooden Pallet (Heat Treated)', 'Packaging', 'EA', 890, 1200, 12, 50, 'ISPM-15 compliant'],
      ['OF-PPR-001', 'A4 Copier Paper 75gsm (Box of 5 reams)', 'Office Supplies', 'BOX', 1150, 1480, 12, 40, '2500 sheets'],
      ['OF-TNR-002', 'Laser Toner Cartridge (Black)', 'Office Supplies', 'EA', 2400, 3200, 18, 15, 'High yield'],
      ['OF-CHR-003', 'Ergonomic Office Chair', 'Office Supplies', 'EA', 6800, 9200, 18, 5, 'Mesh back, adjustable'],
      ['TL-DRL-001', 'Cordless Drill 18V Kit', 'Tools & Equipment', 'EA', 5400, 7200, 18, 8, 'With 2 batteries'],
      ['TL-WRN-002', 'Torque Wrench 1/2" 40-200Nm', 'Tools & Equipment', 'EA', 3150, 4300, 18, 10, 'Click type'],
      ['TL-SFT-003', 'Safety Helmet (ISI marked)', 'Tools & Equipment', 'EA', 260, 390, 18, 120, 'HDPE shell'],
      ['CH-LUB-001', 'Industrial Lubricant ISO VG 68 (20L)', 'Chemicals', 'CAN', 3900, 5100, 18, 12, 'Hydraulic oil'],
      ['CH-CLN-002', 'Degreaser Concentrate (5L)', 'Chemicals', 'CAN', 950, 1350, 18, 30, 'Water-based'],
    ];
    for (const p of products) {
      await c.query(`INSERT INTO products (sku, name, category_id, unit, purchase_price, selling_price, tax_rate, reorder_level, description)
        VALUES ($1,$2,(SELECT id FROM categories WHERE name=$3),$4,$5,$6,$7,$8,$9)`, p);
    }
    // Opening stock (ledger OPENING movements + opening balance journal against capital)
    const admin = await one(c, `SELECT id FROM users WHERE role_code='ADMIN'`);
    const opening: [string, string, number][] = [
      ['RM-STL-001', 'WH-MUM', 120], ['RM-STL-002', 'WH-MUM', 380], ['RM-ALU-003', 'WH-MUM', 45], ['EL-PCB-001', 'WH-MUM', 75],
      ['EL-SEN-002', 'WH-MUM', 160], ['EL-CBL-003', 'WH-MUM', 6], ['EL-PSU-004', 'WH-MUM', 90], ['PK-BOX-001', 'WH-MUM', 2400],
      ['PK-WRP-002', 'WH-MUM', 140], ['PK-PLT-003', 'WH-MUM', 35], ['OF-PPR-001', 'WH-MUM', 85], ['OF-TNR-002', 'WH-MUM', 9],
      ['OF-CHR-003', 'WH-MUM', 14], ['TL-DRL-001', 'WH-MUM', 22], ['TL-WRN-002', 'WH-MUM', 18], ['TL-SFT-003', 'WH-MUM', 300],
      ['CH-LUB-001', 'WH-MUM', 30], ['CH-CLN-002', 'WH-MUM', 20],
      ['RM-STL-001', 'WH-DEL', 60], ['EL-SEN-002', 'WH-DEL', 70], ['PK-BOX-001', 'WH-DEL', 1200], ['TL-SFT-003', 'WH-DEL', 150], ['OF-PPR-001', 'WH-DEL', 30],
    ];
    let value = 0;
    for (const [sku, wh, qty] of opening) {
      const p = await one(c, 'SELECT id, purchase_price FROM products WHERE sku=$1', [sku]);
      const w = await one(c, 'SELECT id FROM warehouses WHERE code=$1', [wh]);
      await postStockMovement(c, { productId: p.id, warehouseId: w.id, type: 'OPENING', qtyIn: qty, unitCost: p.purchase_price, referenceType: 'OPENING', reason: 'Opening balance', userId: admin.id });
      value += qty * p.purchase_price;
    }
    await postJournal(c, { description: 'Opening inventory balance', sourceType: 'OPENING_STOCK', sourceId: 1, userId: admin.id,
      lines: [{ accountCode: ACC.INVENTORY, debit: round2(value) }, { accountCode: ACC.EQUITY, credit: round2(value) }] });
    await postJournal(c, { description: 'Owner capital introduced (bank)', sourceType: 'OPENING_CAPITAL', sourceId: 1, userId: admin.id,
      lines: [{ accountCode: ACC.BANK, debit: 2_500_000 }, { accountCode: ACC.EQUITY, credit: 2_500_000 }] });
  });
  return true;
}

/* ───────── Business documents via the real API ───────── */

type Api = (token: string, method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<any>;

export async function seedTransactions(api: Api) {
  const login = async (email: string) => (await api('', 'POST', '/api/v1/auth/login', { email, password: DEMO_PASSWORD })).data.accessToken as string;
  const [proc, mgr, mgrIt, wh, whDel, sales, fin, admin] = await Promise.all([
    login('procurement@enterprisex.local'), login('manager@enterprisex.local'), login('manager.it@enterprisex.local'),
    login('warehouse@enterprisex.local'), login('warehouse.delhi@enterprisex.local'), login('sales@enterprisex.local'),
    login('finance@enterprisex.local'), login('admin@enterprisex.local'),
  ]);
  const id = async (table: string, col: string, val: string) => (await one(pool, `SELECT id FROM ${table} WHERE ${col}=$1`, [val])).id;
  const P = async (sku: string) => id('products', 'sku', sku);
  const V = async (code: string) => id('vendors', 'code', code);
  const C = async (code: string) => id('customers', 'code', code);
  const WMUM = await id('warehouses', 'code', 'WH-MUM');
  const WDEL = await id('warehouses', 'code', 'WH-DEL');
  const OPS = await id('departments', 'code', 'OPS');
  const IT = await id('departments', 'code', 'IT');

  interface PoPlan { vendor: string; wh: number; dept: number; days: number; items: [string, number][]; stage: string; invoiceDays?: number; pay?: 'full' | 'partial' | 'none'; partial?: number }
  const poPlans: PoPlan[] = [
    { vendor: 'VEN-001', wh: WMUM, dept: OPS, days: 150, items: [['RM-STL-001', 40], ['RM-STL-002', 120]], stage: 'paid', invoiceDays: 145, pay: 'full' },
    { vendor: 'VEN-002', wh: WMUM, dept: OPS, days: 125, items: [['EL-PCB-001', 30], ['EL-SEN-002', 60]], stage: 'paid', invoiceDays: 120, pay: 'full' },
    { vendor: 'VEN-003', wh: WMUM, dept: OPS, days: 100, items: [['PK-BOX-001', 1500], ['PK-WRP-002', 50]], stage: 'paid', invoiceDays: 95, pay: 'full' },
    { vendor: 'VEN-005', wh: WMUM, dept: OPS, days: 80, items: [['TL-DRL-001', 10], ['TL-WRN-002', 12]], stage: 'invoiced', invoiceDays: 75, pay: 'partial', partial: 40000 },
    { vendor: 'VEN-002', wh: WMUM, dept: OPS, days: 55, items: [['EL-PSU-004', 40], ['EL-CBL-003', 8]], stage: 'invoiced', invoiceDays: 50, pay: 'none' },
    { vendor: 'VEN-006', wh: WMUM, dept: OPS, days: 35, items: [['CH-LUB-001', 15], ['CH-CLN-002', 40]], stage: 'invoiced', invoiceDays: 30, pay: 'none' },
    { vendor: 'VEN-001', wh: WDEL, dept: OPS, days: 20, items: [['RM-STL-001', 30], ['RM-ALU-003', 40]], stage: 'partial' },
    { vendor: 'VEN-003', wh: WMUM, dept: OPS, days: 12, items: [['PK-PLT-003', 60], ['PK-BOX-001', 600]], stage: 'ordered' },
    { vendor: 'VEN-004', wh: WMUM, dept: IT, days: 8, items: [['OF-TNR-002', 20], ['OF-PPR-001', 40]], stage: 'approved' },
    { vendor: 'VEN-004', wh: WMUM, dept: IT, days: 5, items: [['OF-CHR-003', 25]], stage: 'pending' },
    { vendor: 'VEN-005', wh: WMUM, dept: OPS, days: 4, items: [['TL-SFT-003', 200], ['TL-DRL-001', 6]], stage: 'pending' },
    { vendor: 'VEN-002', wh: WMUM, dept: OPS, days: 6, items: [['EL-PCB-001', 400]], stage: 'rejected' },
    { vendor: 'VEN-006', wh: WMUM, dept: OPS, days: 2, items: [['CH-CLN-002', 25]], stage: 'draft' },
  ];

  let vInv = 7000;
  for (const plan of poPlans) {
    const items = await Promise.all(plan.items.map(async ([sku, qty]) => ({ product_id: await P(sku), quantity: qty })));
    const po = (await api(proc, 'POST', '/api/v1/purchase-orders', { vendor_id: await V(plan.vendor), warehouse_id: plan.wh, department_id: plan.dept, items, notes: 'Seeded demo order' })).data;
    await pool.query('UPDATE purchase_orders SET order_date=$2, expected_date=$3 WHERE id=$1', [po.id, isoDaysAgo(plan.days), isoDaysAgo(plan.days - 10)]);
    if (plan.stage === 'draft') continue;
    await api(proc, 'POST', `/api/v1/purchase-orders/${po.id}/submit`);
    if (plan.stage === 'pending') continue;
    const approver = plan.dept === IT ? mgrIt : mgr;
    if (plan.stage === 'rejected') { await api(approver, 'POST', `/api/v1/purchase-orders/${po.id}/reject`, { reason: 'Quantity far above forecast demand; please split into phased orders.' }); continue; }
    const approved = await api(plan.dept === IT || po.total <= 500000 ? approver : admin, 'POST', `/api/v1/purchase-orders/${po.id}/approve`, { comment: 'Within budget' });
    if (plan.stage === 'approved') continue;
    await api(proc, 'POST', `/api/v1/purchase-orders/${po.id}/send`);
    if (plan.stage === 'ordered') continue;
    const lines = approved.data.items;
    const whToken = plan.wh === WDEL ? whDel : wh;
    if (plan.stage === 'partial') {
      await api(whToken, 'POST', `/api/v1/purchase-orders/${po.id}/receipts`, { items: lines.map((l: any) => ({ po_item_id: l.id, received_qty: Math.floor(l.quantity / 2), damaged_qty: 0 })), notes: 'First delivery' }, { 'Idempotency-Key': randomUUID() });
      continue;
    }
    // full receipt, first line with a couple of damaged units that are re-delivered
    await api(whToken, 'POST', `/api/v1/purchase-orders/${po.id}/receipts`, { items: lines.map((l: any, i: number) => ({ po_item_id: l.id, received_qty: l.quantity, damaged_qty: i === 0 ? 2 : 0 })) }, { 'Idempotency-Key': randomUUID() });
    await api(whToken, 'POST', `/api/v1/purchase-orders/${po.id}/receipts`, { items: [{ po_item_id: lines[0].id, received_qty: 2, damaged_qty: 0 }], notes: 'Replacement for damaged units' }, { 'Idempotency-Key': randomUUID() });
    const inv = (await api(fin, 'POST', '/api/v1/invoices/purchase', { purchase_order_id: po.id, vendor_invoice_no: `VI-${plan.vendor.slice(-3)}-${vInv++}`, invoice_date: isoDaysAgo(plan.invoiceDays!) })).data;
    if (plan.pay === 'full') await api(fin, 'POST', '/api/v1/payments', { invoice_id: inv.id, amount: inv.total, method: 'BANK_TRANSFER', reference_no: `NEFT${vInv}`, payment_date: isoDaysAgo(plan.invoiceDays! - 20) }, { 'Idempotency-Key': randomUUID() });
    if (plan.pay === 'partial') await api(fin, 'POST', '/api/v1/payments', { invoice_id: inv.id, amount: plan.partial, method: 'BANK_TRANSFER', reference_no: `NEFT${vInv}`, payment_date: isoDaysAgo(plan.invoiceDays! - 15) }, { 'Idempotency-Key': randomUUID() });
  }

  // Back-fill realistic timestamps for demo analytics (approval lead time, on-time delivery).
  await pool.query(`UPDATE purchase_orders SET submitted_at = order_date + interval '3 hours' WHERE submitted_at IS NOT NULL`);
  await pool.query(`UPDATE purchase_orders SET approved_at = order_date + (CASE WHEN id % 3 = 0 THEN interval '30 hours' ELSE interval '7 hours' END) WHERE approved_at IS NOT NULL`);
  await pool.query(`UPDATE approvals a SET created_at = CASE WHEN a.action = 'SUBMITTED' THEN po.submitted_at ELSE COALESCE(po.approved_at, po.submitted_at + interval '20 hours') END
    FROM purchase_orders po WHERE po.id = a.entity_id`);
  await pool.query(`UPDATE goods_receipts g SET received_at = po.order_date + (CASE WHEN po.vendor_id % 2 = 0 THEN interval '12 days' ELSE interval '6 days' END) + (g.id % 3) * interval '1 day'
    FROM purchase_orders po WHERE po.id = g.po_id`);

  interface SoPlan { cust: string; wh: number; days: number; items: [string, number][]; stage: string; pay?: 'full' | 'partial' | 'none'; partial?: number }
  const soPlans: SoPlan[] = [
    { cust: 'CUS-001', wh: WMUM, days: 160, items: [['RM-STL-001', 20], ['EL-SEN-002', 15]], stage: 'invoiced', pay: 'full' },
    { cust: 'CUS-003', wh: WMUM, days: 140, items: [['RM-STL-002', 90], ['TL-WRN-002', 4]], stage: 'invoiced', pay: 'full' },
    { cust: 'CUS-002', wh: WMUM, days: 118, items: [['OF-CHR-003', 6], ['OF-PPR-001', 20]], stage: 'invoiced', pay: 'full' },
    { cust: 'CUS-004', wh: WMUM, days: 96, items: [['EL-PCB-001', 25], ['EL-PSU-004', 30]], stage: 'invoiced', pay: 'full' },
    { cust: 'CUS-001', wh: WMUM, days: 85, items: [['PK-BOX-001', 900], ['PK-WRP-002', 40]], stage: 'invoiced', pay: 'partial', partial: 30000 },
    { cust: 'CUS-005', wh: WMUM, days: 70, items: [['OF-PPR-001', 30], ['OF-TNR-002', 4]], stage: 'invoiced', pay: 'none' },
    { cust: 'CUS-003', wh: WMUM, days: 52, items: [['TL-DRL-001', 8], ['TL-SFT-003', 120]], stage: 'invoiced', pay: 'full' },
    { cust: 'CUS-006', wh: WMUM, days: 40, items: [['CH-LUB-001', 10], ['CH-CLN-002', 12]], stage: 'invoiced', pay: 'none' },
    { cust: 'CUS-002', wh: WMUM, days: 22, items: [['EL-SEN-002', 40], ['EL-CBL-003', 3]], stage: 'invoiced', pay: 'partial', partial: 25000 },
    { cust: 'CUS-004', wh: WMUM, days: 9, items: [['RM-ALU-003', 20], ['EL-PCB-001', 10]], stage: 'invoiced', pay: 'none' },
    { cust: 'CUS-001', wh: WDEL, days: 6, items: [['PK-BOX-001', 300], ['TL-SFT-003', 40]], stage: 'fulfilled' },
    { cust: 'CUS-005', wh: WMUM, days: 3, items: [['OF-PPR-001', 10], ['PK-PLT-003', 8]], stage: 'confirmed' },
    { cust: 'CUS-003', wh: WMUM, days: 1, items: [['RM-STL-001', 12]], stage: 'draft' },
  ];
  for (const plan of soPlans) {
    const items = await Promise.all(plan.items.map(async ([sku, qty]) => ({ product_id: await P(sku), quantity: qty })));
    const so = (await api(sales, 'POST', '/api/v1/sales-orders', { customer_id: await C(plan.cust), warehouse_id: plan.wh, items })).data;
    await pool.query('UPDATE sales_orders SET order_date=$2 WHERE id=$1', [so.id, isoDaysAgo(plan.days)]);
    if (plan.stage === 'draft') continue;
    await api(sales, 'POST', `/api/v1/sales-orders/${so.id}/confirm`);
    if (plan.stage === 'confirmed') continue;
    await api(plan.wh === WDEL ? whDel : wh, 'POST', `/api/v1/sales-orders/${so.id}/fulfil`);
    if (plan.stage === 'fulfilled') continue;
    const inv = (await api(sales, 'POST', '/api/v1/invoices/sales', { sales_order_id: so.id, invoice_date: isoDaysAgo(Math.max(plan.days - 2, 0)) })).data;
    const payDate = isoDaysAgo(Math.max(plan.days - 20, 0));
    if (plan.pay === 'full') await api(fin, 'POST', '/api/v1/payments', { invoice_id: inv.id, amount: inv.total, method: 'UPI', reference_no: `UTR${so.id}88`, payment_date: payDate }, { 'Idempotency-Key': randomUUID() });
    if (plan.pay === 'partial') await api(fin, 'POST', '/api/v1/payments', { invoice_id: inv.id, amount: plan.partial, method: 'CHEQUE', reference_no: `CHQ${so.id}21`, payment_date: payDate }, { 'Idempotency-Key': randomUUID() });
  }

  // One manual journal (rent) and one stock adjustment (damage write-off)
  await api(fin, 'POST', '/api/v1/finance/journals', { entry_date: isoDaysAgo(28), description: 'Monthly warehouse rent – Bhiwandi', lines: [{ account_code: '5200', debit: 85000 }, { account_code: '1100', credit: 85000 }] });
  await api(wh, 'POST', '/api/v1/inventory/adjustments', { product_id: await P('TL-SFT-003'), warehouse_id: WMUM, direction: 'OUT', quantity: 5, reason: 'Cracked shells found during cycle count' });
}

async function main() {
  const reset = process.argv.includes('--reset') || process.env.SEED_RESET === 'true';
  const created = await seedReference(reset);
  if (!created) {
    console.log('Seed skipped: database already contains data (use --reset to recreate).');
    await pool.end();
    return;
  }
  process.env.LOG_SILENT = 'true';
  const { createApp } = await import('./app.js');
  const server = createApp().listen(0);
  const port = (server.address() as AddressInfo).port;
  process.env.VENDOR_API_URL = `http://127.0.0.1:${port}/mock/vendor-api`;
  const api: Api = async (token, method, path, body, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json: any = await r.json();
    if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(json.error)}`);
    return json;
  };
  try {
    await seedTransactions(api);
    const counts = await one(pool, `SELECT (SELECT COUNT(*) FROM purchase_orders) po, (SELECT COUNT(*) FROM sales_orders) so, (SELECT COUNT(*) FROM invoices) inv,
      (SELECT COUNT(*) FROM payments) pay, (SELECT COUNT(*) FROM journal_entries) je, (SELECT COUNT(*) FROM stock_movements) mv, (SELECT COUNT(*) FROM audit_logs) audit`);
    console.log('Seed complete:', counts);
    } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await pool.end();
  }}

if (process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js')) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
