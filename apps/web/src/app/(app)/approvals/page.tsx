'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useList } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, dateTime, titleCase } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, PageHeader, StatusBadge } from '@/components/ui';

export default function ApprovalsPage() {
  const { user, can } = useAuth();
  const pending = useQuery({ queryKey: ['/approvals/pending'], queryFn: () => api.get('/approvals/pending').then((r) => r.data) });
  const history = useList('/approvals/history');
  return (
    <>
      <PageHeader title="Approvals" subtitle={can('po:approve') ? <>Your approval limit: <b>{money(user?.approvalLimit)}</b>{user?.role !== 'ADMIN' && ' · scoped to your department'}</> : 'Purchase orders awaiting a manager decision.'} />
      <Card title={`Pending approval (${pending.data?.length ?? 0})`} bodyClass="p-0" className="mb-6">
        <DataTable rows={pending.data} loading={pending.isLoading} error={pending.error} emptyTitle="Inbox zero" emptyMessage="No purchase orders are waiting for approval." rowHref={(r) => `/purchase-orders/${r.id}`} columns={[
          { key: 'po_number', header: 'PO', render: (r) => <span className="font-mono text-xs font-medium">{r.po_number}</span> }, { key: 'vendor_name', header: 'Vendor' },
          { key: 'department_name', header: 'Department' }, { key: 'requested_by', header: 'Requested by' }, { key: 'submitted_at', header: 'Submitted', render: (r) => dateTime(r.submitted_at) },
          { key: 'total', header: 'Amount', align: 'right', render: (r) => <span className="font-semibold">{money(r.total)}</span> },
          ...(can('po:approve') ? [{ key: 'lim', header: 'Your limit', render: (r: any) => r.within_my_limit ? <span className="text-xs font-medium text-emerald-600">Within limit</span> : <span className="text-xs font-medium text-amber-600">Exceeds limit</span> }] : []),
          { key: 'go', header: '', align: 'right', render: (r) => <Link href={`/purchase-orders/${r.id}`} className="btn-secondary btn-sm">Review</Link> },
        ]} />
      </Card>
      <Card title="Approval history" bodyClass="p-0">
        <DataTable rows={history.rows} loading={history.isFetching} error={history.error} meta={history.meta} onPage={history.setPage} rowHref={(r) => `/purchase-orders/${r.entity_id}`} columns={[
          { key: 'created_at', header: 'Timestamp', render: (r) => dateTime(r.created_at) }, { key: 'po_number', header: 'PO', render: (r) => <span className="font-mono text-xs">{r.po_number}</span> },
          { key: 'action', header: 'Action', render: (r) => <StatusBadge status={r.action === 'SUBMITTED' ? 'PENDING_APPROVAL' : r.action} /> },
          { key: 'actor_name', header: 'Actor', render: (r) => <span>{r.actor_name} <span className="text-xs text-slate-400">({titleCase(r.actor_role)})</span></span> },
          { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount) }, { key: 'comment', header: 'Comment / reason', className: 'max-w-[300px] truncate' }]} />
      </Card>
    </>
  );
}
