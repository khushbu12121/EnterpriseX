'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { SlidersHorizontal, Boxes, AlertTriangle, Warehouse, IndianRupee } from 'lucide-react';
import { api } from '@/lib/api';
import { useList } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, moneyCompact, num } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, KpiCard, PageHeader, SearchInput } from '@/components/ui';
import { AdjustStockModal } from '@/components/adjust-modal';
import { useLookups } from '@/components/forms';

function InventoryInner() {
  const { can } = useAuth();
  const sp = useSearchParams();
  const list = useList('/inventory/stock', { lowStock: sp.get('lowStock') ?? '' });
  const summary = useQuery({ queryKey: ['/inventory/summary'], queryFn: () => api.get('/inventory/summary').then((r) => r.data) });
  const { warehouses } = useLookups();
  const [adjust, setAdjust] = useState<any>(null);
  const s = summary.data;
  return (
    <>
      <PageHeader title="Inventory" subtitle="Live stock levels by warehouse. Quantities change only through ledger movements."
        actions={<><Link href="/inventory/ledger" className="btn-secondary">Stock ledger</Link>{can('inventory:adjust') && <button className="btn-primary" onClick={() => setAdjust({})}><SlidersHorizontal className="h-4 w-4" />Adjust stock</button>}</>} />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard label="Inventory value" value={moneyCompact(s?.inventory_value)} icon={<IndianRupee className="h-5 w-5" />} />
        <KpiCard label="Units on hand" value={num(s?.total_units)} icon={<Boxes className="h-5 w-5" />} tone="emerald" />
        <KpiCard label="Stocked SKUs" value={num(s?.stocked_products)} icon={<Warehouse className="h-5 w-5" />} tone="violet" />
        <KpiCard label="Low-stock alerts" value={num(s?.low_stock_count)} icon={<AlertTriangle className="h-5 w-5" />} tone="rose" />
      </div>
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
          <SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} placeholder="Search SKU or product…" />
          <select className="input w-44" value={(list.params.warehouseId as string) ?? ''} onChange={(e) => list.set({ warehouseId: e.target.value })} aria-label="Warehouse">
            <option value="">All warehouses</option>{warehouses.map((w: any) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={list.params.lowStock === 'true'} onChange={(e) => list.set({ lowStock: e.target.checked ? 'true' : '' })} />Low stock only</label>
        </div>
        <DataTable rows={list.rows} rowKey="key" loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage}
          columns={[
            { key: 'sku', header: 'SKU', render: (r) => <Link href={`/products/${r.product_id}`} className="font-mono text-xs text-brand-700 hover:underline">{r.sku}</Link> },
            { key: 'name', header: 'Product', className: 'max-w-[260px] truncate' }, { key: 'category_name', header: 'Category' }, { key: 'warehouse_code', header: 'Warehouse' },
            { key: 'quantity', header: 'On hand', align: 'right', render: (r) => num(r.quantity) }, { key: 'reserved', header: 'Reserved', align: 'right', render: (r) => num(r.reserved) },
            { key: 'available', header: 'Available', align: 'right', render: (r) => <span className="font-medium">{num(r.available)}</span> },
            { key: 'reorder_level', header: 'Reorder', align: 'right' },
            { key: 'value', header: 'Value', align: 'right', render: (r) => money(r.value) },
            { key: 'flag', header: 'Status', render: (r) => r.is_low_stock ? <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">Low stock</span> : <span className="text-xs text-emerald-600">OK</span> },
            ...(can('inventory:adjust') ? [{ key: 'act', header: '', align: 'right' as const, render: (r: any) => <button className="btn-ghost btn-sm" onClick={() => setAdjust({ product_id: r.product_id, warehouse_id: r.warehouse_id })}>Adjust</button> }] : []),
          ]} />
      </Card>
      <AdjustStockModal open={!!adjust} onClose={() => setAdjust(null)} preset={adjust ?? undefined} />
    </>
  );
}

export default function InventoryPage() { return <Suspense><InventoryInner /></Suspense>; }
