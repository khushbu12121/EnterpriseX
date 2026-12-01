'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Pencil, Power } from 'lucide-react';
import { api } from '@/lib/api';
import { useAction, useOne } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, date } from '@/lib/format';
import { Card, ConfirmDialog, DefList, ErrorState, KpiCard, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui';
import { DataTable } from '@/components/table';
import { PartyFormModal } from '@/components/forms';

export default function VendorDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: v, isLoading, error, refetch } = useOne(`/vendors/${id}`);
  const [edit, setEdit] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const toggle = useAction(() => api.patch(`/vendors/${id}/status`, { status: v.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }),
    { success: 'Vendor status updated', invalidate: ['/vendors'], onSuccess: () => setConfirm(false) });
  if (error) return <ErrorState error={error} retry={refetch} />;
  if (isLoading || !v) return <div className="card"><LoadingBlock /></div>;
  return (
    <>
      <PageHeader title={v.name} subtitle={<span className="flex items-center gap-2"><span className="font-mono">{v.code}</span><StatusBadge status={v.status} /></span>}
        actions={can('vendor:write') && <>
          <button className="btn-secondary" onClick={() => setEdit(true)}><Pencil className="h-4 w-4" />Edit</button>
          <button className={v.status === 'ACTIVE' ? 'btn-danger' : 'btn-success'} onClick={() => setConfirm(true)}><Power className="h-4 w-4" />{v.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}</button>
        </>} />
      <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        <KpiCard label="Total purchases" value={money(v.stats.total_purchases)} hint={`${v.stats.po_count} purchase orders`} />
        <KpiCard label="Outstanding payable" value={money(v.outstanding)} tone="amber" />
        <KpiCard label="Payment terms" value={`Net ${v.payment_terms_days}`} tone="violet" />
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card title="Vendor details"><DefList items={[['Contact person', v.contact_person], ['Email', v.email], ['Phone', v.phone], ['GSTIN', <span key="t" className="font-mono">{v.tax_id}</span>], ['Address', v.address], ['Created', date(v.created_at)]]} /></Card>
        <div className="space-y-6 xl:col-span-2">
          <Card title="Purchase history" bodyClass="p-0">
            <DataTable rows={v.purchaseOrders} rowHref={(r) => `/purchase-orders/${r.id}`} emptyTitle="No purchase orders yet" columns={[
              { key: 'po_number', header: 'PO', render: (r) => <span className="font-mono text-xs">{r.po_number}</span> }, { key: 'order_date', header: 'Date', render: (r) => date(r.order_date) },
              { key: 'total', header: 'Total', align: 'right', render: (r) => money(r.total) }, { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />
          </Card>
          <Card title="Vendor invoices" bodyClass="p-0">
            <DataTable rows={v.invoices} rowHref={(r) => `/invoices/${r.id}`} emptyTitle="No invoices recorded" columns={[
              { key: 'invoice_number', header: 'Invoice', render: (r) => <span className="font-mono text-xs">{r.invoice_number}</span> }, { key: 'vendor_invoice_no', header: 'Vendor ref' },
              { key: 'due_date', header: 'Due', render: (r) => date(r.due_date) }, { key: 'total', header: 'Total', align: 'right', render: (r) => money(r.total) },
              { key: 'out', header: 'Outstanding', align: 'right', render: (r) => money(r.total - r.amount_paid) }, { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />
          </Card>
        </div>
      </div>
      <p className="mt-6 text-xs text-slate-400"><Link href="/vendors" className="hover:underline">← Back to vendors</Link></p>
      <PartyFormModal kind="vendor" open={edit} onClose={() => { setEdit(false); refetch(); }} initial={v} />
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} busy={toggle.isPending} onConfirm={() => toggle.mutate(undefined)} tone={v.status === 'ACTIVE' ? 'danger' : 'success'}
        title={v.status === 'ACTIVE' ? 'Deactivate vendor?' : 'Activate vendor?'} confirmLabel={v.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
        message={v.status === 'ACTIVE' ? 'Inactive vendors cannot be used on new purchase orders. Existing documents are not affected.' : 'The vendor will be available for new purchase orders.'} />
    </>
  );
}
