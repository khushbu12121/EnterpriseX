'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useList } from '@/lib/hooks';
import { money, date } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, PageHeader, SearchInput, StatusBadge, Tabs } from '@/components/ui';

function InvoicesInner() {
  const sp = useSearchParams();
  const list = useList('/invoices', { type: sp.get('type') ?? '', status: sp.get('status') ?? '' });
  return (
    <>
      <PageHeader title="Invoices" subtitle="Sales invoices are generated from fulfilled orders; vendor invoices are three-way matched to PO and receipts." />
      <Tabs value={(list.params.type as string) || ''} onChange={(k) => list.set({ type: k })} tabs={[{ key: '', label: 'All' }, { key: 'SALES', label: 'Sales (receivables)' }, { key: 'PURCHASE', label: 'Vendor (payables)' }]} />
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
          <SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} placeholder="Invoice no., vendor ref or party…" />
          <select className="input w-48" value={(list.params.status as string) ?? ''} onChange={(e) => list.set({ status: e.target.value })} aria-label="Status">
            <option value="">All statuses</option>{['ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE'].map((s) => <option key={s} value={s}>{s.replace('_', ' ').toLowerCase()}</option>)}
          </select>
        </div>
        <DataTable rows={list.rows} loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage} rowHref={(r) => `/invoices/${r.id}`} columns={[
          { key: 'invoice_number', header: 'Invoice', render: (r) => <span className="font-mono text-xs font-medium">{r.invoice_number}</span> },
          { key: 'invoice_type', header: 'Type', render: (r) => <span className="text-xs text-slate-500">{r.invoice_type === 'SALES' ? 'Sales' : `Vendor · ${r.vendor_invoice_no}`}</span> },
          { key: 'party_name', header: 'Party', className: 'max-w-[220px] truncate' }, { key: 'invoice_date', header: 'Date', render: (r) => date(r.invoice_date) },
          { key: 'due_date', header: 'Due', render: (r) => <span className={r.display_status === 'OVERDUE' ? 'font-medium text-rose-600' : ''}>{date(r.due_date)}</span> },
          { key: 'total', header: 'Total', align: 'right', render: (r) => money(r.total) },
          { key: 'outstanding', header: 'Outstanding', align: 'right', render: (r) => <span className={r.outstanding > 0 ? 'font-semibold' : 'text-slate-400'}>{money(r.outstanding)}</span> },
          { key: 'display_status', header: 'Status', render: (r) => <StatusBadge status={r.display_status} /> }]} />
      </Card>
    </>
  );
}
export default function InvoicesPage() { return <Suspense><InvoicesInner /></Suspense>; }
