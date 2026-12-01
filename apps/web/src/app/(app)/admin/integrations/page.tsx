'use client';

import { useState } from 'react';
import { Upload, RotateCcw } from 'lucide-react';
import { api } from '@/lib/api';
import { useAction, useList } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, Field, Forbidden, Modal, PageHeader, Spinner, StatusBadge, Tabs } from '@/components/ui';

const SAMPLE = 'sku,name,category,unit,purchase_price,selling_price,tax_rate,reorder_level,description\nPK-TAPE-004,Packing Tape 48mm (Brown),Packaging,RL,38,55,18,200,Synthetic import example\n';

export default function IntegrationsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState('email');
  const notif = useList('/integrations/notifications');
  const logs = useList('/integrations/logs', {}, { enabled: tab === 'vendor' });
  const [retry, setRetry] = useState<any>(null);
  const [recipient, setRecipient] = useState('');
  const [csv, setCsv] = useState(SAMPLE);
  const [importRes, setImportRes] = useState<any>(null);
  const doRetry = useAction(() => api.post(`/integrations/notifications/${retry.id}/retry`, recipient ? { recipient } : {}), { success: 'Notification re-queued', error: 'Retry failed', invalidate: ['/integrations'], onSuccess: () => setRetry(null) });
  const doImport = useAction(() => api.post('/products/import', { csv }), { success: (r) => `Imported: ${r.data.created} created, ${r.data.updated} updated`, error: 'Import rejected', invalidate: ['/products'], onSuccess: (r) => setImportRes(r.data) });
  if (!can('integration:manage')) return <Forbidden />;
  const counts = Object.fromEntries(((notif.meta?.counts as any[]) ?? []).map((c: any) => [c.status, c.n]));
  return (
    <>
      <PageHeader title="Integrations" subtitle="Sandbox / simulated integrations only — no real credentials, gateways or mailboxes are used." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'email', label: `Email outbox (${counts.FAILED ?? 0} failed)` }, { key: 'vendor', label: 'Vendor API calls' }, { key: 'import', label: 'CSV import / export' }]} />
      {tab === 'email' && <Card bodyClass="p-0" title={<span className="text-xs font-normal text-slate-500">Transactional outbox → BullMQ worker (Redis) → simulated SMTP (written to a local log). Recipients at <code>@bounce.example</code> fail deliberately.</span>}>
        <div className="flex gap-2 border-b border-slate-100 px-4 py-3">{['', 'QUEUED', 'SENT', 'FAILED'].map((s) => <button key={s} className={(notif.params.status ?? '') === s ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => notif.set({ status: s })}>{s || 'All'} {s && counts[s] !== undefined && `(${counts[s]})`}</button>)}</div>
        <DataTable rows={notif.rows} loading={notif.isFetching} error={notif.error} meta={notif.meta} onPage={notif.setPage} columns={[
          { key: 'created_at', header: 'Created', render: (r) => dateTime(r.created_at) }, { key: 'event_type', header: 'Event', render: (r) => <span className="font-mono text-[11px]">{r.event_type}</span> },
          { key: 'recipient', header: 'Recipient' }, { key: 'subject', header: 'Subject', className: 'max-w-[260px] truncate' }, { key: 'attempts', header: 'Attempts', align: 'right' },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'last_error', header: 'Last error', className: 'max-w-[220px] truncate text-xs text-rose-600' },
          { key: 'act', header: '', align: 'right', render: (r) => r.status === 'FAILED' && <button className="btn-secondary btn-sm" onClick={() => { setRetry(r); setRecipient(''); }}><RotateCcw className="h-3.5 w-3.5" />Retry</button> }]} />
      </Card>}
      {tab === 'vendor' && <Card bodyClass="p-0" title={<span className="text-xs font-normal text-slate-500">Outbound calls to the vendor API mock: 2 s timeout, up to 3 attempts with exponential backoff, PO number as idempotency key. Vendor codes containing FLAKY / SLOW / DOWN simulate failures.</span>}>
        <DataTable rows={logs.rows} loading={logs.isFetching} error={logs.error} meta={logs.meta} onPage={logs.setPage} columns={[
          { key: 'created_at', header: 'Time', render: (r) => dateTime(r.created_at) }, { key: 'operation', header: 'Operation' }, { key: 'idempotency_key', header: 'Idempotency key', render: (r) => <span className="font-mono text-xs">{r.idempotency_key}</span> },
          { key: 'attempt', header: 'Attempt', align: 'right' }, { key: 'http_status', header: 'HTTP', align: 'right' }, { key: 'duration_ms', header: 'ms', align: 'right' },
          { key: 'status', header: 'Result', render: (r) => <StatusBadge status={r.status} /> }, { key: 'error', header: 'Error', className: 'max-w-[240px] truncate text-xs' }]} />
      </Card>}
      {tab === 'import' && <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title="Product CSV import (all-or-nothing)">
          <p className="mb-3 text-sm text-slate-500">Required columns: sku, name, category, purchase_price, selling_price. Existing SKUs are updated; any invalid row rejects the whole file.</p>
          <textarea className="input font-mono text-xs" rows={8} value={csv} onChange={(e) => setCsv(e.target.value)} aria-label="CSV content" />
          <div className="mt-3 flex items-center justify-between"><label className="btn-secondary btn-sm cursor-pointer"><Upload className="h-3.5 w-3.5" />Load file<input type="file" accept=".csv" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} /></label>
            <button className="btn-primary" disabled={doImport.isPending} onClick={() => doImport.mutate(undefined)}>{doImport.isPending && <Spinner />}Import</button></div>
          {importRes && <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{importRes.created} created, {importRes.updated} updated.</p>}
        </Card>
        <Card title="Exports">
          <ul className="space-y-3 text-sm text-slate-600">
            <li>• <b>Accounting export</b> (journal lines CSV) — Finance → Journal entries → “Accounting export”.</li>
            <li>• <b>Report CSVs</b> — every report in Reports & analytics has a CSV download served by the FastAPI service.</li>
            <li>• <b>Document storage</b> — attachments on purchase orders and invoices are stored by a local filesystem adapter with SHA-256 de-duplication.</li>
          </ul>
        </Card>
      </div>}
      <Modal open={!!retry} onClose={() => setRetry(null)} title="Retry failed notification" footer={<><button className="btn-secondary" onClick={() => setRetry(null)}>Cancel</button><button className="btn-primary" disabled={doRetry.isPending} onClick={() => doRetry.mutate(undefined)}>{doRetry.isPending && <Spinner />}Re-queue</button></>}>
        <p className="mb-3 text-sm text-slate-600">Last error: <span className="text-rose-600">{retry?.last_error}</span></p>
        <Field label="Corrected recipient (optional)" hint={`Currently ${retry?.recipient}`}><input className="input" type="email" value={recipient} onChange={(e) => setRecipient(e.target.value)} /></Field>
      </Modal>
    </>
  );
}
