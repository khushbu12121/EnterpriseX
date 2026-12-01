'use client';

import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { Field, Modal, Spinner } from './ui';

const schema = z.object({
  sku: z.string().trim().min(2).max(40).regex(/^[A-Z0-9-]+$/, 'Uppercase letters, digits, dashes'),
  name: z.string().trim().min(2).max(150),
  description: z.string().max(500).optional(),
  category_id: z.coerce.number().int().positive('Select a category'),
  unit: z.string().trim().min(1).max(10),
  purchase_price: z.coerce.number().min(0),
  selling_price: z.coerce.number().min(0),
  tax_rate: z.coerce.number().min(0).max(100),
  reorder_level: z.coerce.number().int().min(0),
});

export function ProductFormModal({ open, onClose, initial }: { open: boolean; onClose: () => void; initial?: any }) {
  const editing = !!initial?.id;
  const cats = useQuery({ queryKey: ['/products/categories'], queryFn: () => api.get('/products/categories').then((r) => r.data) });
  const { register, handleSubmit, reset, formState: { errors } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) as any });
  useEffect(() => { if (open) reset({ unit: 'EA', tax_rate: 18, reorder_level: 0, ...(initial ?? {}), description: initial?.description ?? '' }); }, [open, initial, reset]);
  const save = useAction((v: any) => (editing ? api.put(`/products/${initial.id}`, { ...v, is_active: initial.is_active ?? true }) : api.post('/products', v)),
    { success: editing ? 'Product updated' : 'Product created', error: 'Could not save product', invalidate: ['/products'], onSuccess: onClose });
  return (
    <Modal open={open} onClose={onClose} title={editing ? 'Edit product' : 'New product'} size="lg" footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={save.isPending} onClick={handleSubmit((v) => save.mutate(v))}>{save.isPending && <Spinner />}Save</button></>}>
      <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => e.preventDefault()}>
        <Field label="SKU" error={errors.sku?.message}><input className="input font-mono" disabled={editing} {...register('sku')} /></Field>
        <Field label="Name" error={errors.name?.message}><input className="input" {...register('name')} /></Field>
        <Field label="Category" error={errors.category_id?.message}><select className="input" {...register('category_id')}><option value="">Select…</option>{cats.data?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Unit"><input className="input" {...register('unit')} /></Field>
        <Field label="Purchase price (₹)" error={errors.purchase_price?.message}><input className="input" type="number" step="0.01" {...register('purchase_price')} /></Field>
        <Field label="Selling price (₹)" error={errors.selling_price?.message}><input className="input" type="number" step="0.01" {...register('selling_price')} /></Field>
        <Field label="GST rate (%)"><select className="input" {...register('tax_rate')}>{[0, 5, 12, 18, 28].map((r) => <option key={r} value={r}>{r}%</option>)}</select></Field>
        <Field label="Reorder level"><input className="input" type="number" {...register('reorder_level')} /></Field>
        <div className="sm:col-span-2"><Field label="Description"><textarea className="input" rows={2} {...register('description')} /></Field></div>
        <p className="text-xs text-slate-500 sm:col-span-2">Stock quantities cannot be edited here — use a stock adjustment, goods receipt or shipment so every change is recorded in the stock ledger.</p>
      </form>
    </Modal>
  );
}
