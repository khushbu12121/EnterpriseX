'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { Card, Field, Spinner } from './ui';
import { useLookups } from './forms';
import { OrderLines, toPayloadLines, validateLines, type Line } from './order-lines';

export function PurchaseOrderForm({ initial }: { initial?: any }) {
  const router = useRouter();
  const { user } = useAuth();
  const { vendors, warehouses, products, departments } = useLookups();
  const [vendorId, setVendorId] = useState<string>(initial ? String(initial.vendor_id) : '');
  const [warehouseId, setWarehouseId] = useState<string>(initial ? String(initial.warehouse_id) : '');
  const [departmentId, setDepartmentId] = useState<string>(initial ? String(initial.department_id) : String(user?.departmentId ?? ''));
  const [expected, setExpected] = useState<string>(initial?.expected_date ?? '');
  const [notes, setNotes] = useState<string>(initial?.notes ?? '');
  const [lines, setLines] = useState<Line[]>(initial?.items?.map((i: any) => ({ product_id: i.product_id, quantity: i.quantity, unit_price: i.unit_price })) ?? [{ product_id: '', quantity: 1, unit_price: '' }]);
  const [errs, setErrs] = useState<Record<string, any>>({});
  const save = useAction((submit: boolean) => {
    const body = { vendor_id: Number(vendorId), warehouse_id: Number(warehouseId), department_id: Number(departmentId), expected_date: expected || null, notes: notes || null, items: toPayloadLines(lines) };
    return (initial ? api.put(`/purchase-orders/${initial.id}`, body) : api.post('/purchase-orders', body)).then(async (r) => (submit ? api.post(`/purchase-orders/${r.data.id}/submit`) : r));
  }, { success: (r) => `${r.data.po_number} saved${r.data.status === 'PENDING_APPROVAL' ? ' and submitted for approval' : ' as draft'}`, error: 'Could not save purchase order', invalidate: ['/purchase-orders', '/dashboard', '/approvals'],
    onSuccess: (r) => router.push(`/purchase-orders/${r.data.id}`) });
  const go = (submit: boolean) => {
    const e: Record<string, any> = {};
    if (!vendorId) e.vendor = 'Select a vendor';
    if (!warehouseId) e.warehouse = 'Select a delivery warehouse';
    if (!departmentId) e.department = 'Select a department';
    const le = validateLines(lines);
    if (Object.keys(le).length) e.lines = le;
    setErrs(e);
    if (!Object.keys(e).length) save.mutate(submit);
  };
  return (
    <div className="space-y-6">
      <Card title="Order header">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Field label="Vendor" error={errs.vendor}><select className="input" value={vendorId} onChange={(e) => setVendorId(e.target.value)}><option value="">Select vendor…</option>{vendors.map((v: any) => <option key={v.id} value={v.id}>{v.code} — {v.name}</option>)}</select></Field>
          <Field label="Deliver to" error={errs.warehouse}><select className="input" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">Select warehouse…</option>{warehouses.map((w: any) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}</select></Field>
          <Field label="Requesting department" error={errs.department} hint="Determines which manager approves"><select className="input" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}><option value="">Select…</option>{departments.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
          <Field label="Expected delivery"><input type="date" className="input" value={expected} onChange={(e) => setExpected(e.target.value)} /></Field>
          <div className="md:col-span-2"><Field label="Notes"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} /></Field></div>
        </div>
      </Card>
      <Card title="Line items"><OrderLines lines={lines} setLines={setLines} products={products} priceField="purchase_price" errors={errs.lines} /></Card>
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={() => router.back()}>Cancel</button>
        <button className="btn-secondary" disabled={save.isPending} onClick={() => go(false)}>{save.isPending && <Spinner />}Save draft</button>
        <button className="btn-primary" disabled={save.isPending} onClick={() => go(true)}>{save.isPending && <Spinner />}Save & submit for approval</button>
      </div>
    </div>
  );
}
