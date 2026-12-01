import { test, expect, type Page } from '@playwright/test';

const SHOTS = process.env.SCREENSHOT_DIR ?? '../evidence/screenshots';
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

async function login(page: Page, who: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(`${who}@enterprisex.local`);
  await page.getByLabel('Password').fill('Password@123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

test('login page, invalid credentials and dashboard KPIs', async ({ page }) => {
  await page.goto('/login');
  await shot(page, '01-login');
  await page.getByLabel('Email').fill('admin@enterprisex.local');
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Invalid email or password')).toBeVisible();
  await login(page, 'admin');
  await expect(page.getByText('Total revenue')).toBeVisible();
  await expect(page.getByText('Inventory value', { exact: true })).toBeVisible();
  await expect(page.getByText('Sales vs procurement')).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, '02-dashboard-admin');
});

test('role-aware navigation and server-side forbidden page', async ({ page }) => {
  await login(page, 'warehouse');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByText('Stock Ledger')).toBeVisible();
  await expect(nav.getByText('Journal Entries')).toHaveCount(0);
  await expect(nav.getByText('Incident Lab')).toHaveCount(0);
  await shot(page, '03-rbac-warehouse-nav');
  await page.goto('/admin/incidents');
  await expect(page.getByText('Access denied')).toBeVisible();
});

test('purchase-to-pay through the UI: create → approve → receive → invoice → pay', async ({ page }) => {
  // Procurement creates and submits
  await login(page, 'procurement');
  await page.goto('/purchase-orders/new');
  await page.locator('select').nth(0).selectOption({ label: 'VEN-003 — GreenLeaf Packaging Co' });
  await page.locator('select').nth(1).selectOption({ label: 'WH-MUM — Mumbai Central Warehouse' });
  await page.getByLabel('Product line 1').selectOption({ index: 8 });
  await page.getByLabel('Quantity').first().fill('25');
  await shot(page, '04-po-create');
  await page.getByRole('button', { name: 'Save & submit for approval' }).click();
  await expect(page.getByText('Pending Approval').first()).toBeVisible();
  const poUrl = page.url();
  const poNumber = (await page.locator('h1').textContent())!.trim();

  // Manager approves
  await page.getByRole('button', { name: 'Log out' }).click();
  await login(page, 'manager');
  await page.goto('/approvals');
  await expect(page.getByText(poNumber).first()).toBeVisible();
  await shot(page, '05-approvals-queue');
  await page.goto(poUrl);
  await page.getByRole('button', { name: 'Approve' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approved by')).toBeVisible();
  await expect(page.locator('h1 + p').getByText('Approved', { exact: true })).toBeVisible();

  // Warehouse receives (partial)
  await page.getByRole('button', { name: 'Log out' }).click();
  await login(page, 'warehouse');
  await page.goto(poUrl);
  await page.getByRole('button', { name: 'Receive goods' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Received').fill('20');
  await shot(page, '06-goods-receipt-modal');
  await dlg.getByRole('button', { name: 'Confirm receipt' }).click();
  await expect(page.getByText('Partially Received').first()).toBeVisible();
  await page.getByRole('button', { name: 'Receive goods' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm receipt' }).click();
  await expect(page.locator('h1 + p').getByText('Received', { exact: true })).toBeVisible();
  await shot(page, '07-po-received');

  // Finance records vendor invoice and pays
  await page.getByRole('button', { name: 'Log out' }).click();
  await login(page, 'finance');
  await page.goto(poUrl);
  await page.getByRole('button', { name: 'Record vendor invoice' }).click();
  await page.getByRole('dialog').getByPlaceholder('e.g. NIM-55001').fill(`GL-${Date.now()}`);
  await page.getByRole('dialog').getByRole('button', { name: 'Match & record' }).click();
  await page.waitForURL(/\/purchase-orders\//);
  await page.getByText(/^PINV-/).first().click();
  await page.waitForURL(/\/invoices\//);
  await page.getByRole('button', { name: 'Record vendor payment' }).click();
  await shot(page, '08-payment-modal');
  await page.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click();
  await expect(page.locator('h1 + p').getByText('Paid', { exact: true })).toBeVisible();
  await shot(page, '09-invoice-paid-with-journals');
  await page.goto(poUrl);
  await expect(page.locator('h1 + p').getByText('Closed', { exact: true })).toBeVisible();
});

test('order-to-cash: insufficient stock is blocked, then a valid order is confirmed', async ({ page }) => {
  await login(page, 'sales');
  await page.goto('/sales-orders/new');
  await page.locator('select').nth(0).selectOption({ index: 1 });
  await page.locator('select').nth(1).selectOption({ index: 1 });
  await page.getByLabel('Product line 1').selectOption({ index: 13 });
  await page.getByLabel('Quantity').first().fill('999999');
  await page.getByRole('button', { name: 'Create & confirm' }).click();
  await expect(page.getByText(/Only -?\d+ available/)).toBeVisible();
  await shot(page, '10-so-insufficient-stock');
  await page.getByLabel('Quantity').first().fill('1');
  await page.getByRole('button', { name: 'Create & confirm' }).click();
  await expect(page.getByText('Confirmed').first()).toBeVisible();
  await shot(page, '11-so-confirmed');
});

test('module pages render for admin (evidence screenshots)', async ({ page }) => {
  await login(page, 'admin');
  const pages: [string, string, string][] = [
    ['/vendors', 'Vendors', '12-vendors'], ['/inventory', 'Inventory', '13-inventory'], ['/inventory/ledger', 'Stock ledger', '14-stock-ledger'],
    ['/invoices', 'Invoices', '15-invoices'], ['/finance/journals', 'Journal entries', '16-journals'], ['/finance', 'Chart of accounts', '17-chart-of-accounts'],
    ['/reports', 'Reports & analytics', '18-reports-financial-summary'], ['/reports?tab=recon', 'Reports & analytics', '19-reports-reconciliation'],
    ['/reports?tab=vendors', 'Reports & analytics', '20-reports-vendor-performance'], ['/audit', 'Audit trail', '21-audit-trail'],
    ['/admin/integrations', 'Integrations', '22-integrations-email-outbox'], ['/admin/users', 'Users & roles', '23-users-roles'], ['/admin/incidents', 'Incident simulation lab', '24-incident-lab'],
  ];
  for (const [url, heading, name] of pages) {
    await page.goto(url);
    await expect(page.locator('h1')).toContainText(heading);
    await expect(page.getByLabel('Loading')).toHaveCount(0);
    await page.waitForTimeout(1200);
    await shot(page, name);
  }
});

test('incident lab: inject stock mismatch, diagnose, recover', async ({ page }) => {
  await login(page, 'admin');
  await page.goto('/admin/incidents');
  const card = page.locator('section', { hasText: 'Incorrect stock / valuation' });
  await card.getByRole('button', { name: 'Inject' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Inject fault' }).click();
  await expect(card.getByText('1 affected record(s)')).toBeVisible();
  await shot(page, '25-incident-injected');
  await card.getByRole('button', { name: 'Recover' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Recover' }).click();
  await expect(card.getByText('no issues detected')).toBeVisible();
  await shot(page, '26-incident-recovered');
});
