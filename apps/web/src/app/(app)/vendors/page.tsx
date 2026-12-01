'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useList } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, PageHeader, SearchInput, StatusBadge } from '@/components/ui';
import { PartyFormModal } from '@/components/forms';

export default function VendorsPage() {
  const { can } = useAuth();
  const list = useList('/vendors');
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader title="Vendors" subtitle="Supplier master data, purchase history and outstanding payables."
        actions={can('vendor:write') && <button className="btn-primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />New vendor</button>} />
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
          <SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} placeholder="Search name, code, contact…" />
          <select className="input w-40" value={(list.params.status as string) ?? ''} onChange={(e) => list.set({ status: e.target.value })} aria-label="Status filter">
            <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option>
          </select>
        </div>
        <DataTable rows={list.rows} loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage} rowHref={(r) => `/vendors/${r.id}`}
          columns={[
            { key: 'code', header: 'Code', render: (r) => <span className="font-mono text-xs">{r.code}</span> },
            { key: 'name', header: 'Vendor', render: (r) => <div><p className="font-medium text-slate-800">{r.name}</p><p className="text-xs text-slate-400">{r.email}</p></div> },
            { key: 'contact_person', header: 'Contact' },
            { key: 'payment_terms_days', header: 'Terms', render: (r) => `Net ${r.payment_terms_days}` },
            { key: 'total_purchases', header: 'Purchases', align: 'right', render: (r) => money(r.total_purchases) },
            { key: 'outstanding', header: 'Outstanding', align: 'right', render: (r) => <span className={r.outstanding > 0 ? 'font-semibold text-amber-700' : ''}>{money(r.outstanding)}</span> },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          ]} />
      </Card>
      <PartyFormModal kind="vendor" open={open} onClose={() => setOpen(false)} />
    </>
  );
}
