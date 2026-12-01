'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Siren, Syringe, Stethoscope, Wrench, CheckCircle2, AlertTriangle, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { Card, ConfirmDialog, Forbidden, LoadingBlock, PageHeader, Spinner, StatusBadge, ErrorState } from '@/components/ui';

export default function IncidentLab() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const scenarios = useQuery({ queryKey: ['/incidents'], queryFn: () => api.get('/incidents').then((r) => r.data), enabled: can('incident:manage') });
  const health = useQuery({ queryKey: ['/incidents/health-check'], queryFn: () => api.get('/incidents/health-check').then((r) => r.data), enabled: can('incident:manage') });
  const [results, setResults] = useState<Record<string, any>>({});
  const [confirm, setConfirm] = useState<{ key: string; action: string } | null>(null);
  const run = useAction(({ key, action }: { key: string; action: string }) => api.post(`/incidents/${key}/${action}`), {
    success: (r) => `${r.data.scenario}: ${r.data.action} complete`, error: 'Incident action failed', invalidate: ['/incidents', '/dashboard', '/inventory', '/finance'],
    onSuccess: (r) => { setResults((x) => ({ ...x, [r.data.scenario]: r.data })); setConfirm(null); qc.invalidateQueries({ queryKey: ['/incidents/health-check'] }); },
  });
  if (!can('incident:manage')) return <Forbidden />;
  return (
    <>
      <PageHeader title="Incident simulation lab" subtitle="Admin-only. Inject synthetic production-style faults, inspect the evidence, run a controlled recovery and verify the result."
        actions={<button className="btn-secondary" onClick={() => { health.refetch(); scenarios.refetch(); }}><RefreshCw className="h-4 w-4" />Re-run integrity checks</button>} />
      <Card className="mb-6" title={<span className="flex items-center gap-2">System integrity checks {health.data && (health.data.healthy ? <StatusBadge status="MATCHED" /> : <StatusBadge status="FAILED" />)}</span>}>
        {health.isLoading ? <LoadingBlock rows={2} /> : health.error ? <ErrorState error={health.error} /> : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {Object.entries(health.data.checks).map(([k, rows]: [string, any]) => (
              <div key={k} className={`rounded-lg border px-3 py-2.5 ${rows.length ? 'border-rose-200 bg-rose-50' : 'border-emerald-200 bg-emerald-50/60'}`}>
                <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{k.replace(/([A-Z])/g, ' $1')}</p>
                <p className={`mt-1 flex items-center gap-1 text-sm font-semibold ${rows.length ? 'text-rose-700' : 'text-emerald-700'}`}>{rows.length ? <><AlertTriangle className="h-4 w-4" />{rows.length} issue(s)</> : <><CheckCircle2 className="h-4 w-4" />Healthy</>}</p>
              </div>))}
          </div>)}
      </Card>
      {scenarios.isLoading ? <div className="card"><LoadingBlock /></div> : (
        <div className="space-y-5">
          {scenarios.data?.map((s: any) => {
            const r = results[s.key];
            const diag = r?.diagnosisAfter ?? s.diagnosis;
            const issues = Array.isArray(diag) ? diag.length : diag?.duplicates?.length ?? 0;
            return (
              <Card key={s.key} title={<span className="flex items-center gap-2"><Siren className="h-4 w-4 text-rose-500" />{s.title}<StatusBadge status={s.severity} /></span>}>
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                  <div className="space-y-3 text-sm lg:col-span-1">
                    <p className="text-slate-600">{s.description}</p>
                    <p><span className="label">Root cause</span>{s.rootCause}</p>
                    <p><span className="label">Prevention</span>{s.prevention}</p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button className="btn-danger btn-sm" onClick={() => setConfirm({ key: s.key, action: 'inject' })}><Syringe className="h-3.5 w-3.5" />Inject</button>
                      <button className="btn-secondary btn-sm" onClick={() => run.mutate({ key: s.key, action: 'diagnose' })}><Stethoscope className="h-3.5 w-3.5" />Diagnose</button>
                      <button className="btn-success btn-sm" onClick={() => setConfirm({ key: s.key, action: 'recover' })}><Wrench className="h-3.5 w-3.5" />Recover</button>
                    </div>
                  </div>
                  <div className="lg:col-span-2">
                    <p className="label flex items-center gap-2">Evidence {Array.isArray(diag) && (issues ? <span className="text-rose-600">· {issues} affected record(s)</span> : <span className="text-emerald-600">· no issues detected</span>)}</p>
                    <pre className="max-h-72 overflow-auto rounded-lg bg-navy-900 p-3 text-[11px] leading-relaxed text-slate-100">{JSON.stringify(r ? { lastAction: r.action, result: r.result, diagnosisAfter: r.diagnosisAfter } : { diagnosis: s.diagnosis }, null, 2)}</pre>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>)}
      <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} busy={run.isPending} onConfirm={() => run.mutate(confirm!)} tone={confirm?.action === 'inject' ? 'danger' : 'success'}
        title={confirm?.action === 'inject' ? 'Inject synthetic incident?' : 'Run controlled recovery?'} confirmLabel={confirm?.action === 'inject' ? 'Inject fault' : 'Recover'}
        message={confirm?.action === 'inject' ? 'This deliberately corrupts or stresses demo data so the incident can be investigated. Every step is written to the audit trail.' : 'Applies the documented fix and re-runs the diagnosis.'} />
      {run.isPending && <div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-full bg-navy-900 px-4 py-2 text-sm text-white shadow-lg"><Spinner className="mr-2 inline" />Working…</div>}
    </>
  );
}
