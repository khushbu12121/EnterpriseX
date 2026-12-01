'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Lock, Unlock } from 'lucide-react';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, date } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, ConfirmDialog, Field, Modal, PageHeader, Spinner, StatusBadge, Tabs } from '@/components/ui';

export default function FinancePage() {
  const { can } = useAuth();
  const [tab, setTab] = useState('accounts');
  const accounts = useQuery({ queryKey: ['/finance/accounts'], queryFn: () => api.get('/finance/accounts').then((r) => r.data) });
  const periods = useQuery({ queryKey: ['/finance/periods'], queryFn: () => api.get('/finance/periods').then((r) => r.data), enabled: tab === 'periods' });
  const tb = useQuery({ queryKey: ['/finance/trial-balance'], queryFn: () => api.get('/finance/trial-balance').then((r) => r.data), enabled: tab === 'tb' });
  const [newAcc, setNewAcc] = useState(false);
  const [period, setPeriod] = useState<any>(null);
  const togglePeriod = useAction((p: any) => api.patch(`/finance/periods/${p.id}`, { status: p.status === 'OPEN' ? 'CLOSED' : 'OPEN' }), { success: 'Period updated', invalidate: ['/finance'], onSuccess: () => setPeriod(null) });
  const toggleAcc = useAction((a: any) => api.patch(`/finance/accounts/${a.id}/status`, { is_active: !a.is_active }), { success: 'Account updated', error: 'Not allowed', invalidate: ['/finance/accounts'] });
  return (
    <>
      <PageHeader title="Chart of accounts & periods" subtitle="Simplified double-entry ledger. Every journal must balance — enforced in the service and by a database constraint trigger."
        actions={can('finance:write') && tab === 'accounts' && <button className="btn-primary" onClick={() => setNewAcc(true)}><Plus className="h-4 w-4" />New account</button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'accounts', label: 'Chart of accounts' }, { key: 'tb', label: 'Trial balance' }, { key: 'periods', label: 'Financial periods' }]} />
      {tab === 'accounts' && <Card bodyClass="p-0"><DataTable rows={accounts.data} loading={accounts.isLoading} error={accounts.error} columns={[
        { key: 'code', header: 'Code', render: (r) => <span className="font-mono text-xs font-medium">{r.code}</span> }, { key: 'name', header: 'Account' },
        { key: 'type', header: 'Category', render: (r) => <span className="text-xs font-medium text-slate-500">{r.type}</span> },
        { key: 'total_debit', header: 'Debits', align: 'right', render: (r) => money(r.total_debit) }, { key: 'total_credit', header: 'Credits', align: 'right', render: (r) => money(r.total_credit) },
        { key: 'balance', header: 'Balance', align: 'right', render: (r) => <span className="font-semibold">{money(r.balance)}</span> },
        { key: 'sys', header: '', render: (r) => r.is_system && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">SYSTEM</span> },
        { key: 'is_active', header: 'Status', render: (r) => <StatusBadge status={r.is_active ? 'ACTIVE' : 'INACTIVE'} /> },
        ...(can('finance:write') ? [{ key: 'act', header: '', align: 'right' as const, render: (r: any) => !r.is_system && <button className="btn-ghost btn-sm" onClick={() => toggleAcc.mutate(r)}>{r.is_active ? 'Deactivate' : 'Activate'}</button> }] : []),
      ]} /></Card>}
      {tab === 'tb' && <Card title={tb.data ? <span className="flex items-center gap-2">Trial balance {tb.data.balanced ? <StatusBadge status="MATCHED" /> : <StatusBadge status="FAILED" />}</span> : 'Trial balance'} bodyClass="p-0">
        <DataTable rows={tb.data?.rows} rowKey="code" loading={tb.isLoading} error={tb.error} columns={[
          { key: 'code', header: 'Code', render: (r) => <span className="font-mono text-xs">{r.code}</span> }, { key: 'name', header: 'Account' }, { key: 'type', header: 'Type' },
          { key: 'debit', header: 'Debit', align: 'right', render: (r) => money(r.debit) }, { key: 'credit', header: 'Credit', align: 'right', render: (r) => money(r.credit) }]} />
        {tb.data && <div className="flex justify-end gap-10 border-t border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold"><span>Total debit {money(tb.data.totalDebit)}</span><span>Total credit {money(tb.data.totalCredit)}</span></div>}
      </Card>}
      {tab === 'periods' && <Card bodyClass="p-0"><DataTable rows={periods.data} loading={periods.isLoading} error={periods.error} columns={[
        { key: 'name', header: 'Period', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'start_date', header: 'From', render: (r) => date(r.start_date) },
        { key: 'end_date', header: 'To', render: (r) => date(r.end_date) }, { key: 'entry_count', header: 'Journals', align: 'right' }, { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ...(can('period:manage') ? [{ key: 'act', header: '', align: 'right' as const, render: (r: any) => <button className="btn-ghost btn-sm" onClick={() => setPeriod(r)}>{r.status === 'OPEN' ? <><Lock className="h-3.5 w-3.5" />Close</> : <><Unlock className="h-3.5 w-3.5" />Reopen</>}</button> }] : []),
      ]} /></Card>}
      <NewAccountModal open={newAcc} onClose={() => setNewAcc(false)} />
      <ConfirmDialog open={!!period} onClose={() => setPeriod(null)} busy={togglePeriod.isPending} onConfirm={() => togglePeriod.mutate(period)} tone={period?.status === 'OPEN' ? 'danger' : 'primary'}
        title={period?.status === 'OPEN' ? `Close ${period?.name}?` : `Reopen ${period?.name}?`} message={period?.status === 'OPEN' ? 'No journals (manual or automatic) can be posted into a closed period.' : 'Postings dated in this period will be allowed again.'} />
    </>
  );
}

function NewAccountModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [v, setV] = useState({ code: '', name: '', type: 'EXPENSE' });
  const save = useAction(() => api.post('/finance/accounts', v), { success: 'Account created', error: 'Could not create account', invalidate: ['/finance/accounts'], onSuccess: () => { onClose(); setV({ code: '', name: '', type: 'EXPENSE' }); } });
  return (
    <Modal open={open} onClose={onClose} title="New ledger account" footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined)}>{save.isPending && <Spinner />}Create</button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Code (4 digits)"><input className="input font-mono" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} maxLength={4} /></Field>
        <Field label="Category"><select className="input" value={v.type} onChange={(e) => setV({ ...v, type: e.target.value })}>{['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'].map((t) => <option key={t}>{t}</option>)}</select></Field>
        <div className="col-span-2"><Field label="Name"><input className="input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field></div>
      </div>
    </Modal>
  );
}
