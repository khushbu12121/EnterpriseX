'use client';

import { useState } from 'react';
import { Plus, Pencil } from 'lucide-react';
import { useList } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, PageHeader, SearchInput, StatusBadge } from '@/components/ui';
import { PartyFormModal } from '@/components/forms';

export default function CustomersPage() {
  const { can } = useAuth();
  const list = useList('/customers');
  const [editing, setEditing] = useState<any>(null);
  return (
    <>
      <PageHeader title="Customers" subtitle="Synthetic customer accounts and receivable balances."
        actions={can('customer:write') && <button className="btn-primary" onClick={() => setEditing({})}><Plus className="h-4 w-4" />New customer</button>} />
      <Card bodyClass="p-0">
        <div className="border-b border-slate-100 px-4 py-3"><SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} /></div>
        <DataTable rows={list.rows} loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage} columns={[
          { key: 'code', header: 'Code', render: (r) => <span className="font-mono text-xs">{r.code}</span> },
          { key: 'name', header: 'Customer', render: (r) => <div><p className="font-medium text-slate-800">{r.name}</p><p className="text-xs text-slate-400">{r.email}</p></div> },
          { key: 'phone', header: 'Phone' }, { key: 'payment_terms_days', header: 'Terms', render: (r) => `Net ${r.payment_terms_days}` },
          { key: 'outstanding', header: 'Receivable', align: 'right', render: (r) => <span className={r.outstanding > 0 ? 'font-semibold text-amber-700' : ''}>{money(r.outstanding)}</span> },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'act', header: '', align: 'right', render: (r) => can('customer:write') && <button className="btn-ghost btn-sm" onClick={() => setEditing(r)} aria-label="Edit"><Pencil className="h-3.5 w-3.5" /></button> },
        ]} />
      </Card>
      <PartyFormModal kind="customer" open={!!editing} onClose={() => setEditing(null)} initial={editing?.id ? editing : undefined} />
    </>
  );
}
