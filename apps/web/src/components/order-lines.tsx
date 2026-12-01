'use client';

import { Plus, Trash2 } from 'lucide-react';
import { money } from '@/lib/format';

export interface Line { product_id: number | ''; quantity: number; unit_price?: number | '' }

/** Shared editable line-items table for purchase and sales orders. Totals shown are previews — the server recomputes authoritatively. */
export function OrderLines({ lines, setLines, products, priceField, showStock, errors }: {
  lines: Line[]; setLines: (l: Line[]) => void; products: any[]; priceField: 'purchase_price' | 'selling_price'; showStock?: boolean; errors?: Record<number, string>;
}) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const update = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  let sub = 0, tax = 0;
  const rows = lines.map((l) => {
    const p = l.product_id ? byId.get(Number(l.product_id)) : null;
    const price = l.unit_price === '' || l.unit_price === undefined ? (p?.[priceField] ?? 0) : Number(l.unit_price);
    const s = Math.round(l.quantity * price * 100) / 100;
    const t = Math.round(s * (p?.tax_rate ?? 0)) / 100;
    sub += s; tax += t;
    return { p, price, s, t };
  });
  return (
    <div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-full divide-y divide-slate-100">
          <thead className="bg-slate-50"><tr>
            <th className="th w-[38%]">Product</th>{showStock && <th className="th text-right">Available</th>}<th className="th w-28 text-right">Qty</th><th className="th w-36 text-right">Unit price</th><th className="th text-right">GST</th><th className="th text-right">Line total</th><th className="th w-10" />
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((l, i) => (
              <tr key={i} className="align-top">
                <td className="px-3 py-2">
                  <select className="input" value={l.product_id} onChange={(e) => update(i, { product_id: e.target.value ? Number(e.target.value) : '', unit_price: '' })} aria-label={`Product line ${i + 1}`}>
                    <option value="">Select product…</option>
                    {products.map((p) => <option key={p.id} value={p.id} disabled={lines.some((x, j) => j !== i && x.product_id === p.id)}>{p.sku} — {p.name}</option>)}
                  </select>
                  {errors?.[i] && <p className="mt-1 text-xs text-rose-600">{errors[i]}</p>}
                </td>
                {showStock && <td className="px-3 py-2 text-right text-sm tabular-nums text-slate-500">{rows[i].p ? rows[i].p.current_stock - (rows[i].p.reserved_stock ?? 0) : '—'}</td>}
                <td className="px-3 py-2"><input className="input text-right" type="number" min={1} step={1} value={l.quantity} onChange={(e) => update(i, { quantity: Math.max(0, Math.floor(Number(e.target.value))) })} aria-label="Quantity" /></td>
                <td className="px-3 py-2"><input className="input text-right" type="number" min={0} step="0.01" placeholder={rows[i].p ? String(rows[i].p[priceField]) : ''} value={l.unit_price ?? ''} onChange={(e) => update(i, { unit_price: e.target.value === '' ? '' : Number(e.target.value) })} aria-label="Unit price" /></td>
                <td className="px-3 py-2.5 text-right text-sm text-slate-500">{rows[i].p ? `${rows[i].p.tax_rate}%` : '—'}</td>
                <td className="px-3 py-2.5 text-right text-sm font-medium tabular-nums">{money(rows[i].s + rows[i].t)}</td>
                <td className="px-2 py-2"><button type="button" className="btn-ghost btn-sm" onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1} aria-label="Remove line"><Trash2 className="h-4 w-4" /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <button type="button" className="btn-secondary btn-sm" onClick={() => setLines([...lines, { product_id: '', quantity: 1, unit_price: '' }])}><Plus className="h-3.5 w-3.5" />Add line</button>
        <dl className="w-64 space-y-1 text-sm">
          <div className="flex justify-between text-slate-500"><dt>Subtotal</dt><dd className="tabular-nums">{money(sub)}</dd></div>
          <div className="flex justify-between text-slate-500"><dt>GST</dt><dd className="tabular-nums">{money(tax)}</dd></div>
          <div className="flex justify-between border-t border-slate-200 pt-1 font-semibold text-slate-900"><dt>Total (preview)</dt><dd className="tabular-nums">{money(sub + tax)}</dd></div>
        </dl>
      </div>
    </div>
  );
}

export function validateLines(lines: Line[]) {
  const errs: Record<number, string> = {};
  lines.forEach((l, i) => {
    if (!l.product_id) errs[i] = 'Select a product';
    else if (!Number.isInteger(l.quantity) || l.quantity <= 0) errs[i] = 'Quantity must be a positive whole number';
  });
  return errs;
}

export const toPayloadLines = (lines: Line[]) => lines.map((l) => ({ product_id: Number(l.product_id), quantity: l.quantity, ...(l.unit_price !== '' && l.unit_price !== undefined ? { unit_price: Number(l.unit_price) } : {}) }));
