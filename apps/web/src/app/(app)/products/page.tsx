'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useList } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, num } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, PageHeader, SearchInput } from '@/components/ui';
import { ProductFormModal } from '@/components/product-form';

export default function ProductsPage() {
  const { can } = useAuth();
  const list = useList('/products');
  const cats = useQuery({ queryKey: ['/products/categories'], queryFn: () => api.get('/products/categories').then((r) => r.data) });
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader title="Product catalogue" subtitle="SKUs, pricing, tax rates and reorder levels."
        actions={can('product:write') && <button className="btn-primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />New product</button>} />
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
          <SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} placeholder="Search SKU or name…" />
          <select className="input w-48" value={(list.params.categoryId as string) ?? ''} onChange={(e) => list.set({ categoryId: e.target.value })} aria-label="Category">
            <option value="">All categories</option>{cats.data?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={list.params.lowStock === 'true'} onChange={(e) => list.set({ lowStock: e.target.checked ? 'true' : '' })} />Low stock only</label>
        </div>
        <DataTable rows={list.rows} loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage} rowHref={(r) => `/products/${r.id}`} columns={[
          { key: 'sku', header: 'SKU', render: (r) => <span className="font-mono text-xs">{r.sku}</span> },
          { key: 'name', header: 'Product', render: (r) => <span className="font-medium text-slate-800">{r.name}</span> },
          { key: 'category_name', header: 'Category' }, { key: 'unit', header: 'Unit' },
          { key: 'purchase_price', header: 'Cost', align: 'right', render: (r) => money(r.purchase_price) },
          { key: 'selling_price', header: 'Price', align: 'right', render: (r) => money(r.selling_price) },
          { key: 'tax_rate', header: 'GST', align: 'right', render: (r) => `${r.tax_rate}%` },
          { key: 'current_stock', header: 'Stock', align: 'right', render: (r) => <span className={r.is_low_stock ? 'font-semibold text-rose-600' : ''}>{num(r.current_stock)}</span> },
          { key: 'reorder_level', header: 'Reorder', align: 'right', render: (r) => num(r.reorder_level) },
        ]} />
      </Card>
      <ProductFormModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
