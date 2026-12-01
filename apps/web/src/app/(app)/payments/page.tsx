'use client';

import { useList } from '@/lib/hooks';
import { money, date } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, PageHeader, SearchInput, StatusBadge, Tabs } from '@/components/ui';

export default function PaymentsPage() {
  const list = useList('/payments');
  return (
    <>
      <PageHeader title="Payments" subtitle="Auditable payment records. Payments are recorded against an invoice from its detail page." />
      <Tabs value={(list.params.direction as string) || ''} onChange={(k) => list.set({ direction: k })} tabs={[{ key: '', label: 'All' }, { key: 'INCOMING', label: 'Customer receipts' }, { key: 'OUTGOING', label: 'Vendor payments' }]} />
      <Card bodyClass="p-0">
        <div className="border-b border-slate-100 px-4 py-3"><SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} placeholder="Payment, invoice or reference…" /></div>
        <DataTable rows={list.rows} loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage} rowHref={(r) => `/invoices/${r.invoice_id}`} columns={[
          { key: 'payment_number', header: 'Payment', render: (r) => <span className="font-mono text-xs font-medium">{r.payment_number}</span> }, { key: 'payment_date', header: 'Date', render: (r) => date(r.payment_date) },
          { key: 'direction', header: 'Direction', render: (r) => <StatusBadge status={r.direction} /> }, { key: 'invoice_number', header: 'Invoice', render: (r) => <span className="font-mono text-xs">{r.invoice_number}</span> },
          { key: 'party_name', header: 'Party', className: 'max-w-[200px] truncate' }, { key: 'method', header: 'Method', render: (r) => r.method.replace('_', ' ') }, { key: 'reference_no', header: 'Reference' },
          { key: 'created_by_name', header: 'Recorded by' }, { key: 'amount', header: 'Amount', align: 'right', render: (r) => <span className="font-semibold">{money(r.amount)}</span> }]} />
      </Card>
    </>
  );
}
