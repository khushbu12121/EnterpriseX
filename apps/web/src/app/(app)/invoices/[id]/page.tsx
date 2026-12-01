'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Wallet } from 'lucide-react';
import { api, idempotencyKey } from '@/lib/api';
import { useAction, useOne } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, date, dateTime, todayIso } from '@/lib/format';
import { Card, DefList, ErrorState, Field, KpiCard, LoadingBlock, Modal, PageHeader, Spinner, StatusBadge } from '@/components/ui';
import { DataTable } from '@/components/table';
import { Documents } from '@/components/documents';

export default function InvoiceDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: inv, isLoading, error, refetch } = useOne(`/invoices/${id}`);
  const [pay, setPay] = useState(false);
  if (error) return <ErrorState error={error} retry={refetch} />;
  if (isLoading || !inv) return <div className="card"><LoadingBlock /></div>;
  const sales = inv.invoice_type === 'SALES';
  return (
    <>
      <PageHeader title={inv.invoice_number} subtitle={<span className="flex items-center gap-2"><StatusBadge status={inv.display_status} />{sales ? 'Sales invoice' : `Vendor invoice ${inv.vendor_invoice_no}`} · {inv.party_name}</span>}
        actions={can('payment:create') && ['ISSUED', 'PARTIALLY_PAID'].includes(inv.status) && <button className="btn-primary" onClick={() => setPay(true)}><Wallet className="h-4 w-4" />{sales ? 'Record customer receipt' : 'Record vendor payment'}</button>} />
      <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        <KpiCard label="Invoice total" value={money(inv.total)} hint={`incl. ${money(inv.tax_total)} GST`} />
        <KpiCard label="Paid" value={money(inv.amount_paid)} tone="emerald" hint={`${inv.payments.length} payment(s)`} />
        <KpiCard label="Outstanding" value={money(inv.outstanding)} tone={inv.display_status === 'OVERDUE' ? 'rose' : 'amber'} hint={`Due ${date(inv.due_date)}`} />
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title="Line items" bodyClass="p-0"><DataTable rows={inv.items} columns={[
            { key: 'sku', header: 'SKU', render: (r) => <span className="font-mono text-xs">{r.sku}</span> }, { key: 'product_name', header: 'Description', className: 'max-w-[240px] truncate' },
            { key: 'quantity', header: 'Qty', align: 'right' }, { key: 'unit_price', header: 'Price', align: 'right', render: (r) => money(r.unit_price) },
            { key: 'line_subtotal', header: 'Taxable', align: 'right', render: (r) => money(r.line_subtotal) }, { key: 'line_tax', header: `GST`, align: 'right', render: (r) => `${money(r.line_tax)} (${r.tax_rate}%)` },
            { key: 'line_total', header: 'Total', align: 'right', render: (r) => money(r.line_total) }]} /></Card>
          <Card title="Payments" bodyClass="p-0"><DataTable rows={inv.payments} emptyTitle="No payments recorded" columns={[
            { key: 'payment_number', header: 'Payment', render: (r) => <span className="font-mono text-xs">{r.payment_number}</span> }, { key: 'payment_date', header: 'Date', render: (r) => date(r.payment_date) },
            { key: 'method', header: 'Method' }, { key: 'reference_no', header: 'Reference' }, { key: 'created_by_name', header: 'Recorded by' },
            { key: 'amount', header: 'Amount', align: 'right', render: (r) => <span className="font-medium">{money(r.amount)}</span> }]} /></Card>
          <Card title="Accounting entries">
            {inv.journals.length === 0 ? <p className="text-sm text-slate-500">No journals.</p> : <div className="space-y-4">{inv.journals.map((j: any) => (
              <div key={j.id} className="rounded-lg border border-slate-200">
                <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/60 px-3 py-2 text-xs"><Link href={`/finance/journals/${j.id}`} className="font-mono font-medium text-brand-700 hover:underline">{j.entry_no}</Link><span className="text-slate-500">{j.description} · {date(j.entry_date)}</span></div>
                <table className="min-w-full text-sm"><tbody>{j.lines.map((l: any, i: number) => (
                  <tr key={i} className="border-b border-slate-50 last:border-0"><td className={`px-3 py-1.5 ${l.credit > 0 ? 'pl-10 text-slate-600' : 'text-slate-800'}`}>{l.account}</td><td className="w-32 px-3 py-1.5 text-right tabular-nums">{l.debit > 0 ? money(l.debit) : ''}</td><td className="w-32 px-3 py-1.5 text-right tabular-nums">{l.credit > 0 ? money(l.credit) : ''}</td></tr>))}</tbody></table>
              </div>))}</div>}
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Invoice details"><DefList items={[['Party', `${inv.party_code} — ${inv.party_name}`], ['Email', inv.party_email], ['Invoice date', date(inv.invoice_date)], ['Due date', date(inv.due_date)],
            ['Source', sales ? <Link key="s" className="text-brand-700 hover:underline" href={`/sales-orders/${inv.sales_order_id}`}>{inv.so_number}</Link> : <Link key="p" className="text-brand-700 hover:underline" href={`/purchase-orders/${inv.purchase_order_id}`}>{inv.po_number}</Link>],
            ['Match status', inv.match_status === 'MATCHED' ? <StatusBadge key="m" status="MATCHED" /> : 'n/a'], ['Created by', inv.created_by_name], ['Created', dateTime(inv.created_at)]]} /></Card>
          <Documents entityType="INVOICE" entityId={inv.id} />
        </div>
      </div>
      {pay && <PaymentModal inv={inv} onClose={() => setPay(false)} />}
    </>
  );
}

function PaymentModal({ inv, onClose }: { inv: any; onClose: () => void }) {
  const key = useMemo(() => idempotencyKey(), []);
  const [amount, setAmount] = useState<string>(String(inv.outstanding));
  const [method, setMethod] = useState('BANK_TRANSFER');
  const [ref, setRef] = useState('');
  const [dt, setDt] = useState(todayIso());
  const n = Number(amount);
  const err = !(n > 0) ? 'Enter an amount greater than zero' : n > inv.outstanding + 1e-9 ? `Cannot exceed outstanding ${money(inv.outstanding)}` : null;
  const save = useAction(() => api.post('/payments', { invoice_id: inv.id, amount: n, method, reference_no: ref || null, payment_date: dt }, { 'Idempotency-Key': key }), {
    success: (r) => (r.data.replayed ? 'Duplicate submission ignored (already recorded)' : `Payment ${r.data.payment.payment_number} recorded — invoice ${r.data.invoice.status.replace('_', ' ').toLowerCase()}`),
    error: 'Payment rejected', invalidate: ['/invoices', '/payments', '/dashboard', '/sales-orders', '/purchase-orders', '/vendors', '/customers'], onSuccess: onClose,
  });
  return (
    <Modal open onClose={onClose} title={`Record payment — ${inv.invoice_number}`} footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={!!err || save.isPending} onClick={() => save.mutate(undefined)}>{save.isPending && <Spinner />}Record payment</button></>}>
      <div className="grid grid-cols-2 gap-4">
        <div className="col-span-2"><Field label="Amount (₹)" error={err ?? undefined} hint={`Outstanding ${money(inv.outstanding)} — partial payments allowed`}><input className="input text-lg font-semibold" type="number" step="0.01" min={0.01} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field></div>
        <Field label="Method"><select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>{['BANK_TRANSFER', 'UPI', 'CHEQUE', 'CASH', 'CARD'].map((m) => <option key={m} value={m}>{m.replace('_', ' ')}</option>)}</select></Field>
        <Field label="Payment date"><input className="input" type="date" value={dt} onChange={(e) => setDt(e.target.value)} /></Field>
        <div className="col-span-2"><Field label="Reference (UTR / cheque no.)"><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} maxLength={60} /></Field></div>
      </div>
      <p className="mt-3 text-[11px] text-slate-400">Simulated payment record — no real gateway. Idempotency key <span className="font-mono">{key}</span> prevents duplicate processing on retry.</p>
    </Modal>
  );
}
