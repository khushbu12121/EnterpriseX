'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Plus } from 'lucide-react';
import { useList } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, date, titleCase } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, PageHeader, SearchInput, StatusBadge } from '@/components/ui';

const STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'];

function PurchaseOrdersInner() {
  const { can } = useAuth();
  const sp = useSearchParams();
  const list = useList('/purchase-orders', { status: sp.get('status') ?? '' });
  return (
    <>
      <PageHeader title="Purchase orders" subtitle="Draft → Pending approval → Approved → Ordered → Received → Closed"
        actions={can('po:create') && <Link href="/purchase-orders/new" className="btn-primary"><Plus className="h-4 w-4" />New purchase order</Link>} />
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
          <SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} placeholder="PO number or vendor…" />
          <select className="input w-52" value={(list.params.status as string) ?? ''} onChange={(e) => list.set({ status: e.target.value })} aria-label="Status">
            <option value="">All statuses</option>{(list.params.status as string)?.includes(',') && <option value={list.params.status as string}>Open for receiving</option>}{STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </select>
          <input type="date" className="input w-40" value={(list.params.from as string) ?? ''} onChange={(e) => list.set({ from: e.target.value })} aria-label="From" />
          <input type="date" className="input w-40" value={(list.params.to as string) ?? ''} onChange={(e) => list.set({ to: e.target.value })} aria-label="To" />
        </div>
        <DataTable rows={list.rows} loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage} rowHref={(r) => `/purchase-orders/${r.id}`}
          emptyAction={can('po:create') && <Link href="/purchase-orders/new" className="btn-primary">Create purchase order</Link>}
          columns={[
            { key: 'po_number', header: 'PO number', render: (r) => <span className="font-mono text-xs font-medium text-slate-800">{r.po_number}</span> },
            { key: 'vendor_name', header: 'Vendor' }, { key: 'order_date', header: 'Order date', render: (r) => date(r.order_date) },
            { key: 'warehouse_code', header: 'Deliver to' }, { key: 'created_by_name', header: 'Requested by' },
            { key: 'total', header: 'Total', align: 'right', render: (r) => <span className="font-medium">{money(r.total)}</span> },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          ]} />
      </Card>
    </>
  );
}

export default function PurchaseOrdersPage() { return <Suspense><PurchaseOrdersInner /></Suspense>; }
