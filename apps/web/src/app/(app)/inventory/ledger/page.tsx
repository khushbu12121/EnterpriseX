'use client';

import Link from 'next/link';
import { useList } from '@/lib/hooks';
import { dateTime, money } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, PageHeader, SearchInput, StatusBadge } from '@/components/ui';
import { useLookups } from '@/components/forms';

export default function LedgerPage() {
  const list = useList('/inventory/ledger', { pageSize: 25 });
  const { warehouses } = useLookups();
  return (
    <>
      <PageHeader title="Stock ledger" subtitle="Append-only, auditable record of every stock movement. Inventory balances are derived from these entries." />
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
          <SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} placeholder="SKU, product or reference…" />
          <select className="input w-48" value={(list.params.type as string) ?? ''} onChange={(e) => list.set({ type: e.target.value })} aria-label="Movement type">
            <option value="">All movement types</option>{['OPENING', 'PURCHASE_RECEIPT', 'SALES_SHIPMENT', 'ADJUSTMENT', 'RETURN'].map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
          </select>
          <select className="input w-40" value={(list.params.warehouseId as string) ?? ''} onChange={(e) => list.set({ warehouseId: e.target.value })} aria-label="Warehouse">
            <option value="">All warehouses</option>{warehouses.map((w: any) => <option key={w.id} value={w.id}>{w.code}</option>)}
          </select>
          <input type="date" className="input w-40" value={(list.params.from as string) ?? ''} onChange={(e) => list.set({ from: e.target.value })} aria-label="From date" />
          <input type="date" className="input w-40" value={(list.params.to as string) ?? ''} onChange={(e) => list.set({ to: e.target.value })} aria-label="To date" />
        </div>
        <DataTable rows={list.rows} loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage} dense columns={[
          { key: 'id', header: '#', render: (r) => <span className="text-xs text-slate-400">{r.id}</span> },
          { key: 'created_at', header: 'Date', render: (r) => dateTime(r.created_at) },
          { key: 'sku', header: 'Product', render: (r) => <Link href={`/products/${r.product_id}`} className="hover:underline"><span className="font-mono text-xs">{r.sku}</span> <span className="text-slate-500">{r.product_name}</span></Link> },
          { key: 'warehouse_code', header: 'WH' }, { key: 'movement_type', header: 'Type', render: (r) => <StatusBadge status={r.movement_type} /> },
          { key: 'reference_no', header: 'Reference', render: (r) => <span className="font-mono text-xs">{r.reference_no ?? '—'}</span> },
          { key: 'qty_in', header: 'In', align: 'right', render: (r) => r.qty_in ? <span className="text-emerald-600">+{r.qty_in}</span> : '' },
          { key: 'qty_out', header: 'Out', align: 'right', render: (r) => r.qty_out ? <span className="text-rose-600">−{r.qty_out}</span> : '' },
          { key: 'balance_after', header: 'Balance', align: 'right', render: (r) => <span className="font-medium">{r.balance_after}</span> },
          { key: 'unit_cost', header: 'Unit cost', align: 'right', render: (r) => money(r.unit_cost) },
          { key: 'user_name', header: 'User' }, { key: 'reason', header: 'Reason', className: 'max-w-[220px] truncate' },
        ]} />
      </Card>
    </>
  );
}
