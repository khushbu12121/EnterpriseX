'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { money, dateTime } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, Forbidden, PageHeader, StatusBadge } from '@/components/ui';

export default function UsersPage() {
  const { can } = useAuth();
  const users = useQuery({ queryKey: ['/users'], queryFn: () => api.get('/users').then((r) => r.data), enabled: can('user:read') });
  const roles = useQuery({ queryKey: ['/users/roles'], queryFn: () => api.get('/users/roles').then((r) => r.data), enabled: can('user:read') });
  if (!can('user:read')) return <Forbidden />;
  return (
    <>
      <PageHeader title="Users & roles" subtitle="Role permissions are stored in the database and enforced by API middleware; approval limits, department and warehouse scopes are enforced per resource." />
      <Card title="Users" bodyClass="p-0" className="mb-6">
        <DataTable rows={users.data} loading={users.isLoading} error={users.error} columns={[
          { key: 'full_name', header: 'Name', render: (r) => <div><p className="font-medium">{r.full_name}</p><p className="text-xs text-slate-400">{r.email}</p></div> },
          { key: 'role_name', header: 'Role' }, { key: 'department_name', header: 'Department' }, { key: 'warehouse_code', header: 'Warehouse scope' },
          { key: 'approval_limit', header: 'Approval limit', align: 'right', render: (r) => r.approval_limit > 0 ? money(r.approval_limit) : '—' },
          { key: 'last_login_at', header: 'Last login', render: (r) => dateTime(r.last_login_at) }, { key: 'is_active', header: 'Status', render: (r) => <StatusBadge status={r.is_active ? 'ACTIVE' : 'INACTIVE'} /> }]} />
      </Card>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {roles.data?.map((r: any) => (
          <Card key={r.code} title={<span>{r.name} <span className="ml-1 font-mono text-[11px] text-slate-400">{r.code}</span></span>}>
            <p className="mb-3 text-sm text-slate-500">{r.description}</p>
            <div className="flex flex-wrap gap-1.5">{r.permissions.map((p: string) => <span key={p} className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">{p}</span>)}</div>
          </Card>))}
      </div>
    </>
  );
}
