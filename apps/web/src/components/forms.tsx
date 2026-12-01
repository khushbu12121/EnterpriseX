'use client';

import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { Field, Modal, Spinner } from './ui';

const partySchema = z.object({
  code: z.string().trim().min(2, 'Min 2 characters').max(20).regex(/^[A-Z0-9-]+$/, 'Uppercase letters, digits, dashes'),
  name: z.string().trim().min(2, 'Name is required').max(150),
  contact_person: z.string().max(100).optional(),
  email: z.union([z.string().email('Invalid email'), z.literal('')]).optional(),
  phone: z.string().max(30).optional(),
  address: z.string().max(300).optional(),
  tax_id: z.string().max(30).optional(),
  payment_terms_days: z.coerce.number().int().min(0).max(365),
});
type PartyForm = z.infer<typeof partySchema>;

export function PartyFormModal({ kind, open, onClose, initial }: { kind: 'vendor' | 'customer'; open: boolean; onClose: () => void; initial?: any }) {
  const editing = !!initial?.id;
  const { register, handleSubmit, reset, formState: { errors } } = useForm<PartyForm>({ resolver: zodResolver(partySchema) as any });
  useEffect(() => { if (open) reset({ payment_terms_days: 30, ...Object.fromEntries(Object.entries(initial ?? {}).map(([k, v]) => [k, v ?? ''])) } as any); }, [open, initial, reset]);
  const base = kind === 'vendor' ? '/vendors' : '/customers';
  const save = useAction((v: PartyForm) => (editing ? api.put(`${base}/${initial.id}`, v) : api.post(base, v)), {
    success: editing ? `${kind === 'vendor' ? 'Vendor' : 'Customer'} updated` : `${kind === 'vendor' ? 'Vendor' : 'Customer'} created`, error: 'Could not save', invalidate: [base], onSuccess: onClose,
  });
  return (
    <Modal open={open} onClose={onClose} title={`${editing ? 'Edit' : 'New'} ${kind}`} size="lg" footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={save.isPending} onClick={handleSubmit((v) => save.mutate(v))}>{save.isPending && <Spinner />}Save</button>
    </>}>
      <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => e.preventDefault()}>
        <Field label="Code" error={errors.code?.message}><input className="input font-mono" disabled={editing} placeholder={kind === 'vendor' ? 'VEN-010' : 'CUS-010'} {...register('code')} /></Field>
        <Field label="Name" error={errors.name?.message}><input className="input" {...register('name')} /></Field>
        {kind === 'vendor' && <Field label="Contact person"><input className="input" {...register('contact_person')} /></Field>}
        <Field label="Email" error={errors.email?.message}><input className="input" type="email" {...register('email')} /></Field>
        <Field label="Phone"><input className="input" {...register('phone')} /></Field>
        <Field label="GSTIN (synthetic)"><input className="input font-mono" {...register('tax_id')} /></Field>
        <Field label="Payment terms (days)" error={errors.payment_terms_days?.message}><input className="input" type="number" {...register('payment_terms_days')} /></Field>
        <div className="sm:col-span-2"><Field label="Address"><textarea className="input" rows={2} {...register('address')} /></Field></div>
      </form>
    </Modal>
  );
}

export function useLookups() {
  const vendors = useQuery({ queryKey: ['/vendors', 'lookup'], queryFn: () => api.get('/vendors?status=ACTIVE&pageSize=100').then((r) => r.data) });
  const customers = useQuery({ queryKey: ['/customers', 'lookup'], queryFn: () => api.get('/customers?pageSize=100').then((r) => r.data), enabled: false });
  const warehouses = useQuery({ queryKey: ['/inventory/warehouses'], queryFn: () => api.get('/inventory/warehouses').then((r) => r.data) });
  const products = useQuery({ queryKey: ['/products', 'lookup'], queryFn: () => api.get('/products?pageSize=100').then((r) => r.data) });
  const departments = useQuery({ queryKey: ['/users/departments'], queryFn: () => api.get('/users/departments').then((r) => r.data) });
  return { vendors: vendors.data ?? [], customers, warehouses: warehouses.data ?? [], products: products.data ?? [], departments: departments.data ?? [] };
}
