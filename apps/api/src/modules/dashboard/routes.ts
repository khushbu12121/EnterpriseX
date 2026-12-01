import { Router } from 'express';
import { pool, one, many } from '../../db.js';
import { asyncHandler, ok } from '../../lib/http.js';
import { requirePermission } from '../../middleware/auth.js';
import { DISPLAY_STATUS_SQL } from '../invoices/routes.js';

export const dashboardRouter = Router();

dashboardRouter.get('/', requirePermission('dashboard:view'), asyncHandler(async (_req, res) => {
  const [kpi, inv, approvals, lowStock, recent, salesTrend, procTrend, byCategory, auditRows, poStatus] = await Promise.all([
    one(pool, `SELECT
        COALESCE((SELECT SUM(subtotal) FROM invoices WHERE invoice_type='SALES' AND status <> 'CANCELLED'),0) AS total_revenue,
        COALESCE((SELECT SUM(total) FROM purchase_orders WHERE status NOT IN ('DRAFT','REJECTED','CANCELLED','PENDING_APPROVAL')),0) AS total_purchases,
        COALESCE((SELECT SUM(total - amount_paid) FROM invoices WHERE invoice_type='SALES' AND status IN ('ISSUED','PARTIALLY_PAID')),0) AS receivables,
        COALESCE((SELECT SUM(total - amount_paid) FROM invoices WHERE invoice_type='PURCHASE' AND status IN ('ISSUED','PARTIALLY_PAID')),0) AS payables,
        (SELECT COUNT(*)::int FROM invoices i WHERE ${DISPLAY_STATUS_SQL} = 'OVERDUE') AS overdue_invoices,
        (SELECT COUNT(*)::int FROM invoices WHERE status IN ('ISSUED','PARTIALLY_PAID')) AS outstanding_invoices,
        (SELECT COUNT(*)::int FROM sales_orders WHERE status IN ('CONFIRMED','PROCESSING')) AS open_sales_orders`),
    one(pool, `SELECT COALESCE(SUM(i.quantity * p.purchase_price),0) AS inventory_value, COALESCE(SUM(i.quantity),0)::int AS units FROM inventory i JOIN products p ON p.id=i.product_id`),
    one(pool, `SELECT COUNT(*)::int AS n, COALESCE(SUM(total),0) AS value FROM purchase_orders WHERE status='PENDING_APPROVAL'`),
    many(pool, `SELECT p.id, p.sku, p.name, p.reorder_level, COALESCE(s.q,0)::int AS current_stock FROM products p
                LEFT JOIN (SELECT product_id, SUM(quantity) q FROM inventory GROUP BY product_id) s ON s.product_id=p.id
                WHERE p.is_active AND COALESCE(s.q,0) <= p.reorder_level ORDER BY COALESCE(s.q,0) - p.reorder_level, p.sku LIMIT 8`),
    many(pool, `(SELECT 'PAYMENT' AS kind, p.payment_number AS ref, p.amount, p.created_at, CASE WHEN p.direction='INCOMING' THEN 'Customer receipt' ELSE 'Vendor payment' END AS label FROM payments p ORDER BY p.id DESC LIMIT 6)
                UNION ALL (SELECT 'INVOICE', i.invoice_number, i.total, i.created_at, CASE WHEN i.invoice_type='SALES' THEN 'Sales invoice' ELSE 'Vendor invoice' END FROM invoices i ORDER BY i.id DESC LIMIT 6)
                UNION ALL (SELECT 'GOODS_RECEIPT', g.grn_number, g.total_value, g.received_at, 'Goods received' FROM goods_receipts g ORDER BY g.id DESC LIMIT 6)
                UNION ALL (SELECT 'SALES_ORDER', s.so_number, s.total, s.created_at, 'Sales order ' || lower(s.status) FROM sales_orders s ORDER BY s.id DESC LIMIT 6)
                ORDER BY created_at DESC LIMIT 10`),
    many(pool, `SELECT to_char(m, 'YYYY-MM') AS month, COALESCE(SUM(i.subtotal),0) AS revenue, COUNT(i.id)::int AS invoices
                FROM generate_series(date_trunc('month', CURRENT_DATE) - interval '5 months', date_trunc('month', CURRENT_DATE), interval '1 month') m
                LEFT JOIN invoices i ON i.invoice_type='SALES' AND i.status <> 'CANCELLED' AND date_trunc('month', i.invoice_date) = m GROUP BY m ORDER BY m`),
    many(pool, `SELECT to_char(m, 'YYYY-MM') AS month, COALESCE(SUM(po.total),0) AS purchases, COUNT(po.id)::int AS orders
                FROM generate_series(date_trunc('month', CURRENT_DATE) - interval '5 months', date_trunc('month', CURRENT_DATE), interval '1 month') m
                LEFT JOIN purchase_orders po ON po.status NOT IN ('DRAFT','REJECTED','CANCELLED','PENDING_APPROVAL') AND date_trunc('month', po.order_date) = m GROUP BY m ORDER BY m`),
    many(pool, `SELECT c.name AS category, COALESCE(SUM(i.quantity*p.purchase_price),0) AS value, COALESCE(SUM(i.quantity),0)::int AS units
                FROM categories c JOIN products p ON p.category_id=c.id LEFT JOIN inventory i ON i.product_id=p.id GROUP BY c.name ORDER BY value DESC`),
    many(pool, `SELECT a.id, a.action, a.entity_type, a.entity_id, a.created_at, u.full_name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 8`),
    many(pool, `SELECT status, COUNT(*)::int AS count FROM purchase_orders GROUP BY status ORDER BY status`),
  ]);
  ok(res, {
    kpis: { ...kpi, ...inv, pending_approvals: approvals.n, pending_approval_value: approvals.value, low_stock_count: lowStock.length },
    lowStock, recentTransactions: recent, salesTrend, procurementTrend: procTrend, inventoryByCategory: byCategory, recentAudit: auditRows, poStatus,
  });
}));
