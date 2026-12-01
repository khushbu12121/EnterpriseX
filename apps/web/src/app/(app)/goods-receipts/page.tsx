'use client';

import Link from 'next/link';
import { useList } from '@/lib/hooks';
import { money, dateTime } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, PageHeader, SearchInput } from '@/components/ui';

export default function GoodsReceiptsPage() {
  const list = useList('/goods-receipts');
  return (
    <>
      <PageHeader title="Goods receipts" subtitle="Receipts are recorded from an approved purchase order. Each is idempotent and posts stock, ledger and GRNI atomically."
        actions={<Link href="/purchase-orders?status=APPROVED,ORDERED,PARTIALLY_RECEIVED" className="btn-secondary">Open POs to receive</Link>} />
      <Card bodyClass="p-0">
        <div className="border-b border-slate-100 px-4 py-3"><SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} placeholder="GRN, PO or vendor…" /></div>
        <DataTable rows={list.rows} loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage} rowHref={(r) => `/purchase-orders/${r.po_id}`} columns={[
          { key: 'grn_number', header: 'GRN', render: (r) => <span className="font-mono text-xs font-medium">{r.grn_number}</span> },
          { key: 'po_number', header: 'Purchase order', render: (r) => <span className="font-mono text-xs">{r.po_number}</span> }, { key: 'vendor_name', header: 'Vendor' },
          { key: 'warehouse_code', header: 'Warehouse' }, { key: 'received_at', header: 'Received', render: (r) => dateTime(r.received_at) }, { key: 'received_by_name', header: 'Received by' },
          { key: 'units_received', header: 'Units', align: 'right' }, { key: 'units_damaged', header: 'Damaged', align: 'right', render: (r) => r.units_damaged ? <span className="text-rose-600">{r.units_damaged}</span> : 0 },
          { key: 'total_value', header: 'Value', align: 'right', render: (r) => money(r.total_value) }]} />
      </Card>
    </>
  );
}
