import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db.js';
import { config } from '../../config.js';
import { AppError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';

/* ───────────── Outbound client (timeout + bounded retry + idempotency) ───────────── */

const MOCK_API_KEY = 'mock-vendor-key'; // not a secret: sandbox mock only
const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

export function vendorApiBaseUrl() {
  return process.env.VENDOR_API_URL || config.vendorApiUrl || `http://127.0.0.1:${process.env.PORT ?? config.port}/mock/vendor-api`;
}

export async function sendPurchaseOrderToVendor(po: { id: number; po_number: string; vendor_code: string; total: number; items: { sku: string; quantity: number; unit_price: number }[] }, opts: { maxAttempts?: number; timeoutMs?: number } = {}) {
  const maxAttempts = opts.maxAttempts ?? 3;
  const timeoutMs = opts.timeoutMs ?? Number(process.env.VENDOR_API_TIMEOUT_MS ?? config.vendorApiTimeoutMs);
  const body = JSON.stringify({ po_number: po.po_number, vendor_code: po.vendor_code, total: po.total, items: po.items });
  let lastError = '';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const started = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let status: number | null = null;
    try {
      const r = await fetch(`${vendorApiBaseUrl()}/orders`, {
        method: 'POST', signal: ctrl.signal,
        // Same idempotency key on every retry => vendor never creates a duplicate order
        headers: { 'content-type': 'application/json', 'x-api-key': MOCK_API_KEY, 'idempotency-key': po.po_number },
        body,
      });
      status = r.status;
      const json: any = await r.json().catch(() => ({}));
      if (r.ok) {
        await logCall(po.id, po.po_number, attempt, 'SUCCESS', status, Date.now() - started, null);
        return { ackRef: String(json.ack_ref), attempts: attempt };
      }
      lastError = json?.error ?? `HTTP ${status}`;
      if (!RETRYABLE.has(status)) {
        await logCall(po.id, po.po_number, attempt, 'FAILED', status, Date.now() - started, lastError);
        throw new AppError(502, 'VENDOR_API_REJECTED', `Vendor API rejected the order: ${lastError}`);
      }
    } catch (e: any) {
      if (e instanceof AppError) throw e;
      lastError = e?.name === 'AbortError' ? `Timeout after ${timeoutMs}ms` : (e?.message ?? 'Network error');
    } finally {
      clearTimeout(timer);
    }
    const final = attempt === maxAttempts;
    await logCall(po.id, po.po_number, attempt, final ? 'FAILED' : 'RETRY', status, Date.now() - started, lastError);
    if (!final) await new Promise((r) => setTimeout(r, 150 * 2 ** (attempt - 1)));
  }
  logger.warn('vendor_api_unavailable', { po: po.po_number, lastError });
  throw new AppError(503, 'VENDOR_API_UNAVAILABLE', `Vendor API unavailable after ${maxAttempts} attempts (${lastError}). The PO remains APPROVED; retry later.`);
}

async function logCall(poId: number, key: string, attempt: number, status: string, http: number | null, ms: number, error: string | null) {
  await pool.query(
    `INSERT INTO integration_logs (integration, operation, reference_type, reference_id, idempotency_key, attempt, status, http_status, duration_ms, error)
     VALUES ('VENDOR_API','SEND_PURCHASE_ORDER','PURCHASE_ORDER',$1,$2,$3,$4,$5,$6,$7)`,
    [poId, key, attempt, status, http, ms, error]).catch(() => undefined);
}

/* ───────────── Simulated external vendor API (sandbox) ───────────── */
// Behaviour by vendor code: contains SLOW => sleeps 5s (timeout), FLAKY => 503 twice then OK, DOWN => always 503.

export const vendorApiMock = Router();
const acks = new Map<string, { ack_ref: string; received_at: string }>();
const flakyCounter = new Map<string, number>();

const orderSchema = z.object({
  po_number: z.string().min(3),
  vendor_code: z.string().min(2),
  total: z.number().nonnegative(),
  items: z.array(z.object({ sku: z.string(), quantity: z.number().int().positive(), unit_price: z.number().nonnegative() })).min(1),
});

vendorApiMock.post('/orders', async (req, res) => {
  if (req.header('x-api-key') !== MOCK_API_KEY) return res.status(401).json({ error: 'invalid api key' });
  const key = req.header('idempotency-key');
  if (!key) return res.status(400).json({ error: 'idempotency-key header required' });
  const parsed = orderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid order payload' });
  const existing = acks.get(key);
  if (existing) return res.status(200).json({ ...existing, replayed: true });
  const code = parsed.data.vendor_code;
  if (code.includes('DOWN')) return res.status(503).json({ error: 'vendor system down' });
  if (code.includes('FLAKY')) {
    const n = (flakyCounter.get(key) ?? 0) + 1;
    flakyCounter.set(key, n);
    if (n <= 2) return res.status(503).json({ error: 'temporary failure' });
  }
  if (code.includes('SLOW')) await new Promise((r) => setTimeout(r, 5000));
  const ack = { ack_ref: `ACK-${code}-${Date.now().toString(36).toUpperCase()}`, received_at: new Date().toISOString() };
  acks.set(key, ack);
  res.status(201).json(ack);
});
