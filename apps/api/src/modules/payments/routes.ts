import { Router } from 'express';
import { z } from 'zod';
import { pool, one, many, withTransaction } from '../../db.js';
import { asyncHandler, ok, parse, paginationSchema, pageMeta, Where } from '../../lib/http.js';
import { notFound, businessRule, badRequest, conflict } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { toCents, fromCents } from '../../lib/money.js';
import { nextNumber } from '../../lib/numbering.js';
import { requirePermission } from '../../middleware/auth.js';
import { postJournal } from '../finance/posting.js';
import { ACC } from '../finance/accounts.js';
import { enqueueNotification, flushOutbox } from '../integrations/notifications.js';
import { getInvoiceDetail, maybeClosePurchaseOrder } from '../invoices/routes.js';

export const paymentsRouter = Router();

const paymentBody = z.object({
  invoice_id: z.coerce.number().int().positive(),
  amount: z.coerce.number().positive('Amount must be greater than zero').max(1e10),
  payment_date: z.string().date().optional(),
  method: z.enum(['BANK_TRANSFER', 'CHEQUE', 'CASH', 'UPI', 'CARD']),
  reference_no: z.string().trim().max(60).optional().nullable(),
});

paymentsRouter.get('/', requirePermission('payment:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema.extend({ direction: z.enum(['INCOMING', 'OUTGOING']).optional() }), req.query);
  const w = new Where();
  if (q.direction) w.add('p.direction = ?', q.direction);
  if (q.search) w.add('(p.payment_number ILIKE ? OR i.invoice_number ILIKE ? OR p.reference_no ILIKE ?)', ...Array(3).fill(`%${q.search}%`));
  const from = `FROM payments p JOIN invoices i ON i.id=p.invoice_id LEFT JOIN customers c ON c.id=i.customer_id LEFT JOIN vendors v ON v.id=i.vendor_id JOIN users u ON u.id=p.created_by`;
  const total = (await one(pool, `SELECT COUNT(*)::int n ${from} ${w.sql}`, w.params)).n;
  const rows = await many(pool,
    `SELECT p.*, i.invoice_number, i.invoice_type, COALESCE(c.name, v.name) AS party_name, u.full_name AS created_by_name
     ${from} ${w.sql} ORDER BY p.id DESC LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

/**
 * Record a payment. Guarantees: amount ≤ outstanding (checked under row lock + DB CHECK),
 * exactly-once via Idempotency-Key, invoice status update, balanced journal, audit — all atomic.
 */
paymentsRouter.post('/', requirePermission('payment:create'), asyncHandler(async (req, res) => {
  const key = req.header('idempotency-key');
  if (!key || key.length < 8 || key.length > 100) throw badRequest('Idempotency-Key header (8-100 chars) is required for payments');
  const b = parse(paymentBody, req.body);

  const replay = async () => {
    const existing = await one(pool, 'SELECT * FROM payments WHERE idempotency_key=$1', [key]);
    if (!existing) return null;
    if (existing.invoice_id !== b.invoice_id || toCents(existing.amount) !== toCents(b.amount)) {
      throw conflict('Idempotency-Key was already used for a different payment request');
    }
    return { payment: existing, replayed: true, invoice: await getInvoiceDetail(pool, existing.invoice_id) };
  };
  const prior = await replay();
  if (prior) return ok(res, prior);

  try {
    const payment = await withTransaction(async (c) => {
      const inv = await one(c, 'SELECT * FROM invoices WHERE id=$1 FOR UPDATE', [b.invoice_id]);
      if (!inv) throw notFound('Invoice');
      // Re-check under the invoice lock: a concurrent request with the same key may have just committed.
      if (await one(c, 'SELECT 1 FROM payments WHERE idempotency_key=$1', [key])) return null;
      if (!['ISSUED', 'PARTIALLY_PAID'].includes(inv.status)) throw businessRule(`Invoice ${inv.invoice_number} is ${inv.status} and cannot accept payments`);
      const outstandingC = toCents(inv.total) - toCents(inv.amount_paid);
      const amountC = toCents(b.amount);
      if (amountC > outstandingC) {
        throw businessRule(`Payment ₹${b.amount} exceeds outstanding balance ₹${fromCents(outstandingC)}`, { outstanding: fromCents(outstandingC), attempted: b.amount });
      }
      const direction = inv.invoice_type === 'SALES' ? 'INCOMING' : 'OUTGOING';
      const number = await nextNumber(c, 'seq_payment');
      const p = await one(c,
        `INSERT INTO payments (payment_number, invoice_id, direction, amount, payment_date, method, reference_no, idempotency_key, created_by)
         VALUES ($1,$2,$3,$4,COALESCE($5::date, CURRENT_DATE),$6,$7,$8,$9) RETURNING *`,
        [number, inv.id, direction, b.amount, b.payment_date ?? null, b.method, b.reference_no ?? null, key, req.user!.id]);
      const newPaidC = toCents(inv.amount_paid) + amountC;
      const newStatus = newPaidC === toCents(inv.total) ? 'PAID' : 'PARTIALLY_PAID';
      await c.query('UPDATE invoices SET amount_paid=$2, status=$3 WHERE id=$1', [inv.id, fromCents(newPaidC), newStatus]);
      await postJournal(c, {
        date: p.payment_date, description: `${direction === 'INCOMING' ? 'Receipt from customer' : 'Payment to vendor'} ${number} for ${inv.invoice_number}`,
        sourceType: 'PAYMENT', sourceId: p.id, userId: req.user!.id,
        lines: direction === 'INCOMING'
          ? [{ accountCode: ACC.BANK, debit: b.amount }, { accountCode: ACC.AR, credit: b.amount }]
          : [{ accountCode: ACC.AP, debit: b.amount }, { accountCode: ACC.BANK, credit: b.amount }],
      });
      if (newStatus === 'PAID') {
        if (inv.sales_order_id) await c.query(`UPDATE sales_orders SET status='CLOSED', updated_at=now() WHERE id=$1 AND status='INVOICED'`, [inv.sales_order_id]);
        if (inv.purchase_order_id) await maybeClosePurchaseOrder(c, inv.purchase_order_id);
      }
      const party = await one(c, 'SELECT COALESCE(c.email, v.email) AS email FROM invoices i LEFT JOIN customers c ON c.id=i.customer_id LEFT JOIN vendors v ON v.id=i.vendor_id WHERE i.id=$1', [inv.id]);
      if (party?.email) {
        await enqueueNotification(c, { event: 'PAYMENT_RECORDED', recipient: party.email, subject: `Payment ${number} recorded`,
          body: `A payment of ₹${b.amount} was recorded against ${inv.invoice_number}. Status: ${newStatus}.`, dedupeKey: `payment-${p.id}` });
      }
      await audit(c, req, 'PAYMENT_RECORDED', 'PAYMENT', p.id, { invoice: inv.invoice_number, amount: b.amount, method: b.method, newStatus });
      return p;
    });
    if (!payment) return ok(res, await replay());
    void flushOutbox();
    ok(res, { payment, replayed: false, invoice: await getInvoiceDetail(pool, b.invoice_id) }, 201);
  } catch (e: any) {
    if (e?.code === '23505' && e?.constraint === 'payments_idempotency_key_key') {
      const r = await replay();
      if (r) return ok(res, r);
    }
    throw e;
  }
}));
