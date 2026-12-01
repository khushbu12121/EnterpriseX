'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { api, analytics } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, todayIso } from '@/lib/format';
import { Card, Field, Forbidden, PageHeader, Spinner } from '@/components/ui';

interface L { account_code: string; debit: string; credit: string; memo: string }

export default function NewJournal() {
  const router = useRouter();
  const { can } = useAuth();
  const accounts = useQuery({ queryKey: ['/finance/accounts'], queryFn: () => api.get('/finance/accounts').then((r) => r.data) });
  const [desc, setDesc] = useState('');
  const [dt, setDt] = useState(todayIso());
  const [lines, setLines] = useState<L[]>([{ account_code: '', debit: '', credit: '', memo: '' }, { account_code: '', debit: '', credit: '', memo: '' }]);
  const [check, setCheck] = useState<any>(null);
  const payload = lines.filter((l) => l.account_code).map((l) => ({ account_code: l.account_code, debit: l.debit || '0', credit: l.credit || '0', memo: l.memo || undefined }));
  // Live validation by the FastAPI finance service (separate API boundary)
  useEffect(() => {
    if (payload.length === 0) { setCheck(null); return; }
    const t = setTimeout(() => analytics.post('/finance/journal/validate', { lines: payload, known_accounts: accounts.data?.filter((a: any) => a.is_active).map((a: any) => a.code) })
      .then(setCheck).catch((e) => setCheck({ valid: false, errors: [e.message] })), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(payload), accounts.data]);
  const post = useAction(() => api.post('/finance/journals', { entry_date: dt, description: desc, lines: payload.map((l) => ({ ...l, debit: Number(l.debit), credit: Number(l.credit) })) }),
    { success: (r) => `Journal ${r.data.entry_no} posted`, error: 'Journal rejected', invalidate: ['/finance'], onSuccess: (r) => router.push(`/finance/journals/${r.data.id}`) });
  if (!can('finance:write')) return <Forbidden />;
  const set = (i: number, p: Partial<L>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return (
    <>
      <PageHeader title="Manual journal entry" subtitle="Lines are validated live by the FastAPI finance service and again by the ERP API and database on posting." />
      <div className="space-y-6">
        <Card><div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          <Field label="Entry date"><input type="date" className="input" value={dt} onChange={(e) => setDt(e.target.value)} /></Field>
          <div className="md:col-span-3"><Field label="Description"><input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Monthly warehouse rent" /></Field></div>
        </div></Card>
        <Card title="Lines" bodyClass="p-0">
          <table className="min-w-full divide-y divide-slate-100">
            <thead className="bg-slate-50"><tr><th className="th w-[34%]">Account</th><th className="th w-40 text-right">Debit</th><th className="th w-40 text-right">Credit</th><th className="th">Memo</th><th className="th w-10" /></tr></thead>
            <tbody className="divide-y divide-slate-100">{lines.map((l, i) => (
              <tr key={i}>
                <td className="px-3 py-2"><select className="input" value={l.account_code} onChange={(e) => set(i, { account_code: e.target.value })} aria-label="Account"><option value="">Select account…</option>
                  {accounts.data?.filter((a: any) => a.is_active).map((a: any) => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}</select></td>
                <td className="px-3 py-2"><input className="input text-right" type="number" step="0.01" min={0} value={l.debit} onChange={(e) => set(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} aria-label="Debit" /></td>
                <td className="px-3 py-2"><input className="input text-right" type="number" step="0.01" min={0} value={l.credit} onChange={(e) => set(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} aria-label="Credit" /></td>
                <td className="px-3 py-2"><input className="input" value={l.memo} onChange={(e) => set(i, { memo: e.target.value })} aria-label="Memo" /></td>
                <td className="px-2"><button className="btn-ghost btn-sm" disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove"><Trash2 className="h-4 w-4" /></button></td>
              </tr>))}</tbody>
          </table>
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 px-4 py-3">
            <button className="btn-secondary btn-sm" onClick={() => setLines([...lines, { account_code: '', debit: '', credit: '', memo: '' }])}><Plus className="h-3.5 w-3.5" />Add line</button>
            {check && <div className="flex items-center gap-6 text-sm">
              <span>Debit <b className="tabular-nums">{money(Number(check.total_debit ?? 0))}</b></span><span>Credit <b className="tabular-nums">{money(Number(check.total_credit ?? 0))}</b></span>
              {check.valid ? <span className="flex items-center gap-1 font-medium text-emerald-600"><CheckCircle2 className="h-4 w-4" />Balanced</span> : <span className="flex items-center gap-1 font-medium text-rose-600"><AlertTriangle className="h-4 w-4" />Not valid</span>}
            </div>}
          </div>
          {check && !check.valid && <ul className="border-t border-rose-100 bg-rose-50/60 px-4 py-2 text-xs text-rose-700">{check.errors?.map((e: string) => <li key={e}>• {e}</li>)}</ul>}
        </Card>
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={() => router.back()}>Cancel</button>
          <button className="btn-primary" disabled={post.isPending || desc.trim().length < 5} onClick={() => post.mutate(undefined)} title="The server re-validates; unbalanced entries are rejected">{post.isPending && <Spinner />}Post journal</button>
        </div>
      </div>
    </>
  );
}
