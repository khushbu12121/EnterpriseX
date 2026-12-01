'use client';

import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useLookups } from './forms';
import { Field, Modal, Spinner } from './ui';
import { useAuth } from '@/lib/auth';

const schema = z.object({
  product_id: z.coerce.number().int().positive('Select a product'),
  warehouse_id: z.coerce.number().int().positive('Select a warehouse'),
  direction: z.enum(['IN', 'OUT']),
  quantity: z.coerce.number().int().positive('Quantity must be a positive whole number'),
  reason: z.string().trim().min(5, 'Give a reason (min 5 characters)').max(300),
});

export function AdjustStockModal({ open, onClose, preset }: { open: boolean; onClose: () => void; preset?: { product_id?: number; warehouse_id?: number } }) {
  const { products, warehouses } = useLookups();
  const { user } = useAuth();
  const { register, handleSubmit, reset, formState: { errors } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) as any });
  useEffect(() => { if (open) reset({ direction: 'OUT', warehouse_id: user?.warehouseId ?? undefined, ...preset } as any); }, [open, preset, reset, user]);
  const save = useAction((v: any) => api.post('/inventory/adjustments', v), {
    success: (r) => `Adjustment posted (ledger #${r.data.movement.id}${r.data.journalEntryNo ? `, ${r.data.journalEntryNo}` : ''})`, error: 'Adjustment rejected',
    invalidate: ['/inventory', '/products', '/dashboard'], onSuccess: onClose,
  });
  return (
    <Modal open={open} onClose={onClose} title="Post stock adjustment" footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={save.isPending} onClick={handleSubmit((v) => save.mutate(v))}>{save.isPending && <Spinner />}Post adjustment</button></>}>
      <form className="grid grid-cols-2 gap-4" onSubmit={(e) => e.preventDefault()}>
        <div className="col-span-2"><Field label="Product" error={errors.product_id?.message}><select className="input" {...register('product_id')}><option value="">Select…</option>{products.map((p: any) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}</select></Field></div>
        <Field label="Warehouse" error={errors.warehouse_id?.message}><select className="input" {...register('warehouse_id')}><option value="">Select…</option>{warehouses.map((w: any) => <option key={w.id} value={w.id}>{w.code}</option>)}</select></Field>
        <Field label="Direction"><select className="input" {...register('direction')}><option value="IN">Increase (IN)</option><option value="OUT">Decrease (OUT)</option></select></Field>
        <Field label="Quantity" error={errors.quantity?.message}><input className="input" type="number" min={1} {...register('quantity')} /></Field>
        <div className="col-span-2"><Field label="Reason" error={errors.reason?.message}><input className="input" placeholder="e.g. Cycle count variance, damaged in storage" {...register('reason')} /></Field></div>
        <p className="col-span-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-500">Creates an ADJUSTMENT movement in the stock ledger and a valuation journal (Inventory ↔ Inventory Adjustments) at standard cost. Stock can never go negative or below reserved quantities.</p>
      </form>
    </Modal>
  );
}
