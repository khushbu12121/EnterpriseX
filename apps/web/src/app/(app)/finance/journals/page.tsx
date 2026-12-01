'use client';

import Link from 'next/link';
import { Plus, Download } from 'lucide-react';
import { api, downloadText } from '@/lib/api';
import { useList } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/components/toast';
import { money, date, titleCase } from '@/lib/format';
import { DataTable } from '@/components/table';
import { Card, PageHeader, SearchInput, StatusBadge } from '@/components/ui';

const SOURCES = ['GOODS_RECEIPT', 'PURCHASE_INVOICE', 'SALES_SHIPMENT', 'SALES_INVOICE', 'PAYMENT', 'STOCK_ADJUSTMENT', 'MANUAL', 'REVERSAL', 'OPENING_STOCK', 'OPENING_CAPITAL'];

export default function JournalsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const list = useList('/finance/journals', { pageSize: 20 });
  const exportCsv = async () => {
    try { downloadText(await api.text(`/finance/journals/export.csv`), 'enterprisex-journal-export.csv'); toast.success('Accounting export downloaded'); }
    catch (e) { toast.error('Export failed', e); }
  };
  return (
    <>
      <PageHeader title="Journal entries" subtitle="System postings are created automatically by business events; manual journals are validated before posting."
        actions={<><button className="btn-secondary" onClick={exportCsv}><Download className="h-4 w-4" />Accounting export (CSV)</button>
          {can('finance:write') && <Link href="/finance/journals/new" className="btn-primary"><Plus className="h-4 w-4" />Manual journal</Link>}</>} />
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
          <SearchInput value={(list.params.search as string) ?? ''} onChange={(v) => list.set({ search: v })} placeholder="Entry no. or description…" />
          <select className="input w-52" value={(list.params.sourceType as string) ?? ''} onChange={(e) => list.set({ sourceType: e.target.value })} aria-label="Source">
            <option value="">All sources</option>{SOURCES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </select>
          <input type="date" className="input w-40" value={(list.params.from as string) ?? ''} onChange={(e) => list.set({ from: e.target.value })} aria-label="From" />
          <input type="date" className="input w-40" value={(list.params.to as string) ?? ''} onChange={(e) => list.set({ to: e.target.value })} aria-label="To" />
        </div>
        <DataTable rows={list.rows} loading={list.isFetching} error={list.error} retry={list.refetch} meta={list.meta} onPage={list.setPage} rowHref={(r) => `/finance/journals/${r.id}`} columns={[
          { key: 'entry_no', header: 'Entry', render: (r) => <span className="font-mono text-xs font-medium">{r.entry_no}</span> }, { key: 'entry_date', header: 'Date', render: (r) => date(r.entry_date) },
          { key: 'period_name', header: 'Period' }, { key: 'source_type', header: 'Source', render: (r) => <span className="text-xs text-slate-500">{titleCase(r.source_type)}</span> },
          { key: 'description', header: 'Description', className: 'max-w-[320px] truncate' },
          { key: 'total_debit', header: 'Debit', align: 'right', render: (r) => money(r.total_debit) }, { key: 'total_credit', header: 'Credit', align: 'right', render: (r) => money(r.total_credit) },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.total_debit === r.total_credit ? r.status : 'FAILED'} /> }]} />
      </Card>
    </>
  );
}
