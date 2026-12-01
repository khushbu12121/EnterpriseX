'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { Undo2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAction, useOne } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, date, dateTime, titleCase } from '@/lib/format';
import { Card, ConfirmDialog, DefList, ErrorState, Field, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui';

export default function JournalDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: je, isLoading, error, refetch } = useOne(`/finance/journals/${id}`);
  const [rev, setRev] = useState(false);
  const [reason, setReason] = useState('');
  const reverse = useAction(() => api.post(`/finance/journals/${id}/reverse`, { reason }), { success: (r) => `Reversed by ${r.data.entry_no}`, error: 'Cannot reverse', invalidate: ['/finance'], onSuccess: () => setRev(false) });
  if (error) return <ErrorState error={error} retry={refetch} />;
  if (isLoading || !je) return <div className="card"><LoadingBlock /></div>;
  const balanced = je.total_debit === je.total_credit;
  return (
    <>
      <PageHeader title={je.entry_no} subtitle={<span className="flex items-center gap-2"><StatusBadge status={je.status} />{balanced ? <StatusBadge status="MATCHED" /> : <StatusBadge status="FAILED" />}{je.description}</span>}
        actions={can('finance:write') && je.source_type === 'MANUAL' && je.status === 'POSTED' && <button className="btn-secondary" onClick={() => setRev(true)}><Undo2 className="h-4 w-4" />Reverse</button>} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card title="Lines" className="xl:col-span-2" bodyClass="p-0">
          <table className="min-w-full divide-y divide-slate-100">
            <thead className="bg-slate-50"><tr><th className="th">Account</th><th className="th">Memo</th><th className="th text-right">Debit</th><th className="th text-right">Credit</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{je.lines.map((l: any) => (
              <tr key={l.id}><td className={`td ${l.credit > 0 ? 'pl-10' : ''}`}><span className="font-mono text-xs">{l.account_code}</span> {l.account_name} <span className="text-[10px] text-slate-400">{l.account_type}</span></td>
                <td className="td text-xs text-slate-500">{l.memo}</td><td className="td text-right tabular-nums">{l.debit > 0 && money(l.debit)}</td><td className="td text-right tabular-nums">{l.credit > 0 && money(l.credit)}</td></tr>))}</tbody>
            <tfoot className="bg-slate-50 font-semibold"><tr><td className="td" colSpan={2}>Totals</td><td className="td text-right">{money(je.total_debit)}</td><td className="td text-right">{money(je.total_credit)}</td></tr></tfoot>
          </table>
        </Card>
        <Card title="Entry details"><DefList items={[['Entry date', date(je.entry_date)], ['Period', je.period_name], ['Source', titleCase(je.source_type)], ['Source document', je.source_id ? `#${je.source_id}` : '—'],
          ['Posted by', je.created_by_name], ['Posted at', dateTime(je.created_at)], ['Reversal of', je.reversal_of ? `Entry #${je.reversal_of}` : '—']]} /></Card>
      </div>
      <ConfirmDialog open={rev} onClose={() => setRev(false)} title="Reverse journal?" tone="danger" confirmLabel="Post reversal" busy={reverse.isPending} onConfirm={() => reverse.mutate(undefined)}
        message="A new journal with debits and credits swapped will be posted; the original is marked Reversed. Journals are never deleted.">
        <Field label="Reason (required)"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </ConfirmDialog>
    </>
  );
}
