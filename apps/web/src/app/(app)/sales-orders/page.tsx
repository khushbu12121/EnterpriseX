'use client';

import Link from 'next/link';
import { Plus } from 'lucide-react';
import { useList } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, date, titleCase } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, PageHeader, SearchInput, StatusBadge } from '@/components/ui';

export default function SalesOrdersPage() {
  const { can } = useAuth();
  const list = useList('/sales-orders');
  return (
    <>
      <PageHeader title="Sales orders" subtitle="Draft → Confirmed (stock reserved) → Fulfilled (stock shipped) → Invoiced → Closed"
        actions={can('so:create') && <Link href="/sales-orders/new" className="btn-primary"><Plus className="h-4 w-4" />New sales order</Link>} />
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
          <SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} placeholder="SO number or customer…" />
          <select className="input w-48" value={(list.params.status as string) ?? ''} onChange={(e) => list.set({ status: e.target.value })} aria-label="Status">
            <option value="">All statuses</option>{['DRAFT', 'CONFIRMED', 'PROCESSING', 'FULFILLED', 'INVOICED', 'CLOSED', 'CANCELLED'].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </select>
        </div>
        <DataTable rows={list.rows} loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage} rowHref={(r) => `/sales-orders/${r.id}`} columns={[
          { key: 'so_number', header: 'SO number', render: (r) => <span className="font-mono text-xs font-medium">{r.so_number}</span> },
          { key: 'customer_name', header: 'Customer' }, { key: 'order_date', header: 'Date', render: (r) => date(r.order_date) }, { key: 'warehouse_code', header: 'Ships from' },
          { key: 'created_by_name', header: 'Sales rep' }, { key: 'total', header: 'Total', align: 'right', render: (r) => <span className="font-medium">{money(r.total)}</span> },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />
      </Card>
    </>
  );
}
