import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import swaggerUi from 'swagger-ui-express';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import YAML from 'yaml';
import { config } from './config.js';
import { pool } from './db.js';
import { requestContext, metrics } from './middleware/requestId.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { authenticate } from './middleware/auth.js';
import { authRouter } from './modules/auth/routes.js';
import { vendorsRouter } from './modules/vendors/routes.js';
import { customersRouter } from './modules/customers/routes.js';
import { productsRouter } from './modules/products/routes.js';
import { inventoryRouter } from './modules/inventory/routes.js';
import { purchaseOrdersRouter, goodsReceiptsRouter, approvalsRouter } from './modules/procurement/routes.js';
import { salesOrdersRouter } from './modules/sales/routes.js';
import { invoicesRouter } from './modules/invoices/routes.js';
import { paymentsRouter } from './modules/payments/routes.js';
import { financeRouter } from './modules/finance/routes.js';
import { dashboardRouter } from './modules/dashboard/routes.js';
import { auditRouter } from './modules/audit/routes.js';
import { usersRouter } from './modules/users/routes.js';
import { integrationsRouter } from './modules/integrations/routes.js';
import { vendorApiMock } from './modules/integrations/vendorApi.js';
import { incidentsRouter } from './modules/incidents/routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: config.corsOrigins, credentials: false, exposedHeaders: ['x-request-id', 'content-disposition'] }));
  app.use(express.json({ limit: '1mb' }));
  app.use(requestContext);

  // Health/readiness/metrics
  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'enterprisex-api', time: new Date().toISOString() }));
  app.get('/ready', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ready', database: 'up' });
    } catch {
      res.status(503).json({ status: 'not_ready', database: 'down' });
    }
  });
  app.get('/metrics', (_req, res) => res.json({ ...metrics, uptimeSec: Math.round(process.uptime()), memoryRssMb: Math.round(process.memoryUsage().rss / 1e6), dbPool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount } }));

  // API docs
  const specPath = resolve(process.cwd(), 'openapi.yaml');
  if (existsSync(specPath)) {
    const spec = YAML.parse(readFileSync(specPath, 'utf8'));
    app.get('/api/openapi.json', (_req, res) => res.json(spec));
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'EnterpriseX API' }));
  }

  // Simulated external vendor system (sandbox)
  app.use('/mock/vendor-api', vendorApiMock);

  const v1 = express.Router();
  v1.use('/auth', authRouter);
  v1.use(authenticate); // everything below requires a valid JWT
  v1.use('/dashboard', dashboardRouter);
  v1.use('/vendors', vendorsRouter);
  v1.use('/customers', customersRouter);
  v1.use('/products', productsRouter);
  v1.use('/inventory', inventoryRouter);
  v1.use('/purchase-orders', purchaseOrdersRouter);
  v1.use('/goods-receipts', goodsReceiptsRouter);
  v1.use('/approvals', approvalsRouter);
  v1.use('/sales-orders', salesOrdersRouter);
  v1.use('/invoices', invoicesRouter);
  v1.use('/payments', paymentsRouter);
  v1.use('/finance', financeRouter);
  v1.use('/audit-logs', auditRouter);
  v1.use('/users', usersRouter);
  v1.use('/integrations', integrationsRouter);
  v1.use('/incidents', incidentsRouter);
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
