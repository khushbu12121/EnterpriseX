'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useList } from '@/lib/hooks';
import { dateTime, titleCase } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, Modal, PageHeader, SearchInput } from '@/components/ui';

export default function AuditPage() {
  const list = useList('/audit-logs', { pageSize: 25 });
  const actions = useQuery({ queryKey: ['/audit-logs/actions'], queryFn: () => api.get('/audit-logs/actions').then((r) => r.data) });
  const [sel, setSel] = useState<any>(null);
  return (
    <>
      <PageHeader title="Audit trail" subtitle="Append-only log of security and business events (enforced by a database trigger). Secrets are never logged." />
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
          <SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} placeholder="Action, user or metadata…" />
          <select className="input w-56" value={(list.params.action as string) ?? ''} onChange={(e) => list.set({ action: e.target.value })} aria-label="Action">
            <option value="">All actions</option>{actions.data?.map((a: string) => <option key={a} value={a}>{titleCase(a)}</option>)}
          </select>
          <select className="input w-48" value={(list.params.entityType as string) ?? ''} onChange={(e) => list.set({ entityType: e.target.value })} aria-label="Entity">
            <option value="">All entities</option>{['PURCHASE_ORDER', 'SALES_ORDER', 'INVOICE', 'PAYMENT', 'VENDOR', 'PRODUCT', 'USER', 'JOURNAL', 'INCIDENT'].map((e) => <option key={e} value={e}>{titleCase(e)}</option>)}
          </select>
          <input type="date" className="input w-40" value={(list.params.from as string) ?? ''} onChange={(e) => list.set({ from: e.target.value })} aria-label="From" />
          <input type="date" className="input w-40" value={(list.params.to as string) ?? ''} onChange={(e) => list.set({ to: e.target.value })} aria-label="To" />
        </div>
        <DataTable rows={list.rows} loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage} dense columns={[
          { key: 'created_at', header: 'Timestamp', render: (r) => dateTime(r.created_at) },
          { key: 'user_name', header: 'User', render: (r) => r.user_name ? <span>{r.user_name} <span className="text-[11px] text-slate-400">{titleCase(r.user_role)}</span></span> : <span className="text-slate-400">anonymous</span> },
          { key: 'action', header: 'Action', render: (r) => <span className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${r.action.includes('FAILED') || r.action.includes('REJECT') || r.action.includes('INCIDENT') ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-700'}`}>{r.action}</span> },
          { key: 'entity', header: 'Entity', render: (r) => <span className="text-xs">{titleCase(r.entity_type)} {r.entity_id && <span className="font-mono text-slate-400">#{r.entity_id}</span>}</span> },
          { key: 'metadata', header: 'Metadata', className: 'max-w-[360px] truncate', render: (r) => <button className="max-w-[360px] truncate text-left font-mono text-[11px] text-slate-500 hover:text-brand-700" onClick={() => setSel(r)}>{JSON.stringify(r.metadata)}</button> },
          { key: 'ip_address', header: 'IP', render: (r) => <span className="font-mono text-[11px] text-slate-400">{r.ip_address}</span> },
        ]} />
      </Card>
      <Modal open={!!sel} onClose={() => setSel(null)} title={`Audit event #${sel?.id}`} size="lg">
        {sel && <pre className="overflow-x-auto rounded-lg bg-navy-900 p-4 text-xs text-slate-100">{JSON.stringify(sel, null, 2)}</pre>}
      </Modal>
    </>
  );
}
