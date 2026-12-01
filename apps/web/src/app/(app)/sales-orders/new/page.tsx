'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { Card, Field, Forbidden, PageHeader, Spinner } from '@/components/ui';
import { useLookups } from '@/components/forms';
import { OrderLines, toPayloadLines, validateLines, type Line } from '@/components/order-lines';

export default function NewSalesOrder() {
  const router = useRouter();
  const { can } = useAuth();
  const { warehouses } = useLookups();
  const customers = useQuery({ queryKey: ['/customers', 'all'], queryFn: () => api.get('/customers?pageSize=100').then((r) => r.data) });
  const [customerId, setCustomerId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const stock = useQuery({ queryKey: ['/inventory/stock', warehouseId], enabled: !!warehouseId,
    queryFn: () => api.get(`/inventory/stock?warehouseId=${warehouseId}&pageSize=100`).then((r) => r.data.map((s: any) => ({ id: s.product_id, sku: s.sku, name: s.name, current_stock: s.quantity, reserved_stock: s.reserved }))) });
  const products = useQuery({ queryKey: ['/products', 'lookup'], queryFn: () => api.get('/products?pageSize=100').then((r) => r.data) });
  const merged = (products.data ?? []).map((p: any) => { const s = stock.data?.find((x: any) => x.id === p.id); return { ...p, current_stock: s?.current_stock ?? 0, reserved_stock: s?.reserved_stock ?? 0 }; });
  const [lines, setLines] = useState<Line[]>([{ product_id: '', quantity: 1, unit_price: '' }]);
  const [notes, setNotes] = useState('');
  const [errs, setErrs] = useState<Record<string, any>>({});
  const save = useAction((confirm: boolean) => api.post('/sales-orders', { customer_id: Number(customerId), warehouse_id: Number(warehouseId), notes: notes || null, items: toPayloadLines(lines) })
    .then((r) => (confirm ? api.post(`/sales-orders/${r.data.id}/confirm`) : r)),
  { success: (r) => `${r.data.so_number} ${r.data.status === 'CONFIRMED' ? 'confirmed — stock reserved' : 'saved as draft'}`, error: 'Could not create sales order', invalidate: ['/sales-orders', '/inventory', '/dashboard'], onSuccess: (r) => router.push(`/sales-orders/${r.data.id}`) });
  if (!can('so:create')) return <Forbidden />;
  const go = (confirm: boolean) => {
    const e: Record<string, any> = {};
    if (!customerId) e.customer = 'Select a customer';
    if (!warehouseId) e.warehouse = 'Select a warehouse';
    const le = validateLines(lines);
    lines.forEach((l, i) => { const p = merged.find((x: any) => x.id === l.product_id); if (p && l.quantity > p.current_stock - p.reserved_stock) le[i] = `Only ${p.current_stock - p.reserved_stock} available in this warehouse`; });
    if (Object.keys(le).length) e.lines = le;
    setErrs(e);
    if (!Object.keys(e).length) save.mutate(confirm);
  };
  return (
    <>
      <PageHeader title="New sales order" subtitle="Availability is checked here and re-validated by the server when the order is confirmed." />
      <div className="space-y-6">
        <Card title="Customer & fulfilment">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label="Customer" error={errs.customer}><select className="input" value={customerId} onChange={(e) => setCustomerId(e.target.value)}><option value="">Select customer…</option>{customers.data?.filter((c: any) => c.status === 'ACTIVE').map((c: any) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}</select></Field>
            <Field label="Ship from warehouse" error={errs.warehouse}><select className="input" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">Select warehouse…</option>{warehouses.map((w: any) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}</select></Field>
            <Field label="Notes"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          </div>
        </Card>
        <Card title="Order lines">{warehouseId ? <OrderLines lines={lines} setLines={setLines} products={merged} priceField="selling_price" showStock errors={errs.lines} /> : <p className="text-sm text-slate-500">Select a warehouse to see available stock.</p>}</Card>
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={() => router.back()}>Cancel</button>
          <button className="btn-secondary" disabled={save.isPending} onClick={() => go(false)}>{save.isPending && <Spinner />}Save draft</button>
          <button className="btn-primary" disabled={save.isPending} onClick={() => go(true)}>{save.isPending && <Spinner />}Create & confirm</button>
        </div>
      </div>
    </>
  );
}
