'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { Pencil, SlidersHorizontal } from 'lucide-react';
import { useOne } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, num, dateTime } from '@/lib/format';
import { Card, DefList, ErrorState, KpiCard, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui';
import { DataTable } from '@/components/table';
import { ProductFormModal } from '@/components/product-form';
import { AdjustStockModal } from '@/components/adjust-modal';

export default function ProductDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: p, isLoading, error, refetch } = useOne(`/products/${id}`);
  const [edit, setEdit] = useState(false);
  const [adjust, setAdjust] = useState(false);
  if (error) return <ErrorState error={error} retry={refetch} />;
  if (isLoading || !p) return <div className="card"><LoadingBlock /></div>;
  const total = p.stock.reduce((a: number, s: any) => a + s.quantity, 0);
  const reserved = p.stock.reduce((a: number, s: any) => a + s.reserved, 0);
  return (
    <>
      <PageHeader title={p.name} subtitle={<span className="font-mono">{p.sku}</span>} actions={<>
        {can('inventory:adjust') && <button className="btn-secondary" onClick={() => setAdjust(true)}><SlidersHorizontal className="h-4 w-4" />Adjust stock</button>}
        {can('product:write') && <button className="btn-primary" onClick={() => setEdit(true)}><Pencil className="h-4 w-4" />Edit</button>}
      </>} />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard label="On hand" value={num(total)} hint={`${p.unit} across ${p.stock.length} warehouse(s)`} />
        <KpiCard label="Reserved" value={num(reserved)} hint="For confirmed sales orders" tone="amber" />
        <KpiCard label="Available" value={num(total - reserved)} tone={total <= p.reorder_level ? 'rose' : 'emerald'} hint={`Reorder level ${p.reorder_level}`} />
        <KpiCard label="Stock value" value={money(total * p.purchase_price)} tone="violet" hint={`@ ${money(p.purchase_price)} standard cost`} />
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-6">
          <Card title="Product details"><DefList items={[['Category', p.category_name], ['Unit', p.unit], ['Purchase price', money(p.purchase_price)], ['Selling price', money(p.selling_price)], ['GST rate', `${p.tax_rate}%`], ['Reorder level', p.reorder_level], ['Status', <StatusBadge key="s" status={p.is_active ? 'ACTIVE' : 'INACTIVE'} />], ['Description', p.description]]} /></Card>
          <Card title="Stock by warehouse" bodyClass="p-0"><DataTable rows={p.stock} rowKey="warehouse_id" dense columns={[
            { key: 'warehouse_code', header: 'Warehouse' }, { key: 'quantity', header: 'On hand', align: 'right' }, { key: 'reserved', header: 'Reserved', align: 'right' },
            { key: 'avail', header: 'Available', align: 'right', render: (r) => r.quantity - r.reserved }]} /></Card>
        </div>
        <Card title="Stock history (ledger)" className="xl:col-span-2" bodyClass="p-0">
          <DataTable rows={p.movements} emptyTitle="No stock movements" columns={[
            { key: 'created_at', header: 'Date', render: (r) => dateTime(r.created_at) }, { key: 'movement_type', header: 'Type', render: (r) => <StatusBadge status={r.movement_type} /> },
            { key: 'warehouse_code', header: 'WH' }, { key: 'reference_no', header: 'Reference', render: (r) => <span className="font-mono text-xs">{r.reference_no ?? r.reason ?? '—'}</span> },
            { key: 'qty_in', header: 'In', align: 'right', render: (r) => r.qty_in ? <span className="text-emerald-600">+{r.qty_in}</span> : '' },
            { key: 'qty_out', header: 'Out', align: 'right', render: (r) => r.qty_out ? <span className="text-rose-600">−{r.qty_out}</span> : '' },
            { key: 'balance_after', header: 'Balance', align: 'right' }, { key: 'user_name', header: 'By' }]} />
        </Card>
      </div>
      <ProductFormModal open={edit} onClose={() => { setEdit(false); refetch(); }} initial={p} />
      <AdjustStockModal open={adjust} onClose={() => { setAdjust(false); refetch(); }} preset={{ product_id: p.id }} />
    </>
  );
}
