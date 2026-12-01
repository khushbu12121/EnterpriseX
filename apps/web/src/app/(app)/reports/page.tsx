'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, CheckCircle2, AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { analytics, downloadText, qs, ANALYTICS_URL } from '@/lib/api';
import { money, moneyCompact, titleCase } from '@/lib/format';
import { useToast } from '@/components/toast';
import { Card, ErrorState, Field, KpiCard, LoadingBlock, PageHeader, StatusBadge, Tabs, EmptyState } from '@/components/ui';

const TABS = [
  { key: 'overview', label: 'Financial summary' }, { key: 'sales', label: 'Sales' }, { key: 'purchases', label: 'Purchases' }, { key: 'inventory', label: 'Inventory valuation' },
  { key: 'movements', label: 'Stock movements' }, { key: 'receivables', label: 'Receivables' }, { key: 'payables', label: 'Payables' }, { key: 'vendors', label: 'Vendor performance' },
  { key: 'lowstock', label: 'Low stock' }, { key: 'recon', label: 'Reconciliation' }, { key: 'tax', label: 'GST calculator' },
];
const MONEY = /revenue|tax|subtotal|total|value|spend|outstanding|current|d\d|cost|debit|credit|balance|difference|amount/;
const yearAgo = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d.toISOString().slice(0, 10); };

function useReport(path: string, params: Record<string, unknown> = {}, enabled = true) {
  return useQuery({ queryKey: ['analytics', path, params], queryFn: () => analytics.get(`${path}${qs(params)}`).then((r) => r.data), enabled });
}

function ReportTable({ data, path, params = {} }: { data: any; path: string; params?: Record<string, unknown> }) {
  const toast = useToast();
  const rows: any[] = data?.rows ?? [];
  const cols = rows[0] ? Object.keys(rows[0]) : [];
  const exportCsv = async () => {
    try { downloadText(await analytics.get<string>(`${path}${qs({ ...params, format: 'csv' })}`), `${data.report}.csv`); } catch (e) { toast.error('Export failed', e); }
  };
  return (
    <Card bodyClass="p-0" title={<span className="flex items-center gap-3">{titleCase(data.report)}<span className="text-[11px] font-normal text-slate-400">{data.meta.row_count} rows · {data.meta.query_ms} ms · checksum {data.meta.checksum}</span></span>}
      actions={<button className="btn-secondary btn-sm" onClick={exportCsv}><Download className="h-3.5 w-3.5" />CSV</button>}>
      {!rows.length ? <EmptyState title="No data for this selection" /> : (
        <div className="overflow-x-auto"><table className="min-w-full divide-y divide-slate-100">
          <thead className="bg-slate-50/70"><tr>{cols.map((c) => <th key={c} className={`th ${typeof rows[0][c] === 'number' ? 'text-right' : ''}`}>{titleCase(c)}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{rows.map((r, i) => <tr key={i}>{cols.map((c) => (
            <td key={c} className={`td ${typeof r[c] === 'number' ? 'text-right tabular-nums' : ''}`}>
              {typeof r[c] === 'boolean' ? (r[c] ? 'Yes' : 'No') : typeof r[c] === 'number' && MONEY.test(c) ? money(r[c]) : r[c] === null ? '—' : String(r[c])}</td>))}</tr>)}</tbody>
          {data.totals && <tfoot className="bg-slate-50 font-semibold"><tr>{cols.map((c, i) => <td key={c} className={`td ${i ? 'text-right' : ''}`}>{i === 0 ? 'Total' : data.totals[c] !== undefined ? (MONEY.test(c) ? money(data.totals[c]) : data.totals[c]) : ''}</td>)}</tr></tfoot>}
        </table></div>)}
    </Card>
  );
}

function Loader({ q, children }: { q: any; children: (d: any) => React.ReactNode }) {
  if (q.error) return <div className="card"><ErrorState error={q.error} retry={q.refetch} /></div>;
  if (q.isLoading || !q.data) return <div className="card"><LoadingBlock /></div>;
  return <>{children(q.data)}</>;
}

function DateRange({ v, set }: { v: { from: string; to: string }; set: (x: { from: string; to: string }) => void }) {
  return <div className="flex items-end gap-2"><Field label="From"><input type="date" className="input" value={v.from} onChange={(e) => set({ ...v, from: e.target.value })} /></Field><Field label="To"><input type="date" className="input" value={v.to} onChange={(e) => set({ ...v, to: e.target.value })} /></Field></div>;
}

function Grouped({ path, groups, chartKey }: { path: string; groups: string[]; chartKey: string }) {
  const [range, setRange] = useState({ from: yearAgo(), to: new Date().toISOString().slice(0, 10) });
  const [g, setG] = useState(groups[0]);
  const params = { group_by: g, from: range.from, to: range.to };
  const q = useReport(path, params);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4"><DateRange v={range} set={setRange} />
        <Field label="Group by"><select className="input w-40" value={g} onChange={(e) => setG(e.target.value)}>{groups.map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}</select></Field></div>
      <Loader q={q}>{(d) => <>
        {d.rows.length > 0 && <Card><div className="h-72"><ResponsiveContainer><BarChart data={d.rows.slice(0, 15)}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef2f7" /><XAxis dataKey={Object.keys(d.rows[0])[0]} tick={{ fontSize: 10, fill: '#64748b' }} interval={0} angle={g === 'month' || g === 'day' ? 0 : -20} height={g === 'month' || g === 'day' ? 30 : 70} textAnchor={g === 'month' || g === 'day' ? 'middle' : 'end'} />
          <YAxis tickFormatter={(v) => moneyCompact(v)} tick={{ fontSize: 11, fill: '#64748b' }} width={70} /><Tooltip formatter={(v: any) => money(Number(v))} contentStyle={{ borderRadius: 10, fontSize: 12 }} />
          <Bar dataKey={chartKey} fill="#2563eb" radius={[6, 6, 0, 0]} maxBarSize={44} /></BarChart></ResponsiveContainer></div></Card>}
        <ReportTable data={d} path={path} params={params} /></>}</Loader>
    </div>
  );
}

function Overview() {
  const fin = useReport('/finance/summary');
  const biz = useReport('/reports/summary');
  return (
    <Loader q={fin}>{(f) => <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard label="Revenue" value={moneyCompact(f.profit_and_loss.revenue)} /><KpiCard label="Gross profit" value={moneyCompact(f.profit_and_loss.gross_profit)} hint={`${f.profit_and_loss.gross_margin_pct ?? 0}% margin`} tone="emerald" />
        <KpiCard label="Operating expenses" value={moneyCompact(f.profit_and_loss.operating_expenses)} tone="amber" /><KpiCard label="Net profit" value={moneyCompact(f.profit_and_loss.net_profit)} tone="violet" />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Profit & loss"><dl className="space-y-2 text-sm">{Object.entries(f.profit_and_loss).map(([k, v]) => <div key={k} className="flex justify-between border-b border-slate-50 pb-1.5"><dt className="text-slate-500">{titleCase(k)}</dt><dd className="font-medium tabular-nums">{k.endsWith('pct') ? `${v ?? '—'}%` : money(v as number)}</dd></div>)}</dl></Card>
        <Card title={<span className="flex items-center gap-2">Balance sheet {f.trial_balance_balanced && Math.abs(f.balance_sheet.check) < 0.01 ? <StatusBadge status="MATCHED" /> : <StatusBadge status="FAILED" />}</span>}>
          <dl className="space-y-2 text-sm">{Object.entries(f.balance_sheet).map(([k, v]) => <div key={k} className="flex justify-between border-b border-slate-50 pb-1.5"><dt className="text-slate-500">{k === 'check' ? 'Assets − Liabilities − Equity − Profit' : titleCase(k)}</dt><dd className="font-medium tabular-nums">{money(v as number)}</dd></div>)}</dl></Card>
      </div>
      <Loader q={biz}>{(b) => <Card title="Business summary"><div className="grid grid-cols-2 gap-4 md:grid-cols-3">{Object.entries(b.summary).map(([k, v]) => <div key={k}><p className="text-[11px] uppercase tracking-wide text-slate-400">{titleCase(k)}</p><p className="text-lg font-semibold">{k.startsWith('open') ? String(v) : money(v as number)}</p></div>)}</div></Card>}</Loader>
      <p className="text-xs text-slate-400">Served by the FastAPI finance & analytics service at {ANALYTICS_URL} (read-only over the ERP database).</p>
    </div>}</Loader>
  );
}

function Recon() {
  const inv = useReport('/finance/reconciliation/inventory');
  const sub = useReport('/finance/reconciliation/subledgers');
  return (
    <div className="space-y-6">
      <Loader q={sub}>{(d) => <Card title={<span className="flex items-center gap-2">Control accounts vs sub-ledgers <StatusBadge status={d.status === 'RECONCILED' ? 'MATCHED' : 'FAILED'} /></span>} bodyClass="p-0">
        <table className="min-w-full divide-y divide-slate-100"><thead className="bg-slate-50"><tr><th className="th">Control account</th><th className="th text-right">General ledger</th><th className="th text-right">Sub-ledger</th><th className="th text-right">Difference</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-slate-100">{d.rows.map((r: any) => <tr key={r.code}><td className="td">{r.code} {r.control_account}</td><td className="td text-right">{money(r.gl_balance)}</td><td className="td text-right">{money(r.subledger_balance)}</td><td className="td text-right">{money(r.difference)}</td>
            <td className="td">{r.reconciled ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <AlertTriangle className="h-4 w-4 text-rose-600" />}</td></tr>)}</tbody></table></Card>}</Loader>
      <Loader q={inv}>{(d) => <Card title={<span className="flex items-center gap-2">Inventory: stock ledger vs table vs GL <StatusBadge status={d.status === 'RECONCILED' ? 'MATCHED' : 'FAILED'} /></span>}>
        <div className="grid grid-cols-3 gap-4 text-sm"><div><p className="label">Stock ledger value</p><p className="text-lg font-semibold">{money(d.valuation.stock_ledger_value)}</p></div>
          <div><p className="label">GL 1300 Inventory</p><p className="text-lg font-semibold">{money(d.valuation.gl_inventory_balance)}</p></div><div><p className="label">Difference</p><p className="text-lg font-semibold">{money(d.valuation.difference)}</p></div></div>
        {d.rows.length > 0 && <p className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{d.rows.length} product/warehouse balance(s) differ from the ledger: {d.rows.map((r: any) => `${r.sku}@${r.warehouse} (${r.qty_difference > 0 ? '+' : ''}${r.qty_difference})`).join(', ')}</p>}
      </Card>}</Loader>
    </div>
  );
}

function TaxCalculator() {
  const toast = useToast();
  const [supply, setSupply] = useState({ seller: '27', buyer: '27' });
  const [mode, setMode] = useState('EXCLUSIVE');
  const [rounding, setRounding] = useState('LINE');
  const [lines, setLines] = useState([{ description: 'Industrial Temperature Sensor', quantity: 4, unit_price: 1150, tax_rate: 18, discount_pct: 0 }]);
  const [res, setRes] = useState<any>(null);
  const run = async () => {
    try { setRes(await analytics.post('/finance/tax/calculate', { seller_state_code: supply.seller, buyer_state_code: supply.buyer, price_mode: mode, rounding, lines })); }
    catch (e) { toast.error('Calculation failed', e); setRes(null); }
  };
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      <Card title="Configurable GST calculation">
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Seller state"><input className="input" value={supply.seller} onChange={(e) => setSupply({ ...supply, seller: e.target.value })} maxLength={2} /></Field>
          <Field label="Buyer state"><input className="input" value={supply.buyer} onChange={(e) => setSupply({ ...supply, buyer: e.target.value })} maxLength={2} /></Field>
          <Field label="Prices"><select className="input" value={mode} onChange={(e) => setMode(e.target.value)}><option>EXCLUSIVE</option><option>INCLUSIVE</option></select></Field>
          <Field label="Rounding"><select className="input" value={rounding} onChange={(e) => setRounding(e.target.value)}><option>LINE</option><option>INVOICE</option></select></Field>
        </div>
        {lines.map((l, i) => (
          <div key={i} className="mb-2 grid grid-cols-12 gap-2">
            <input className="input col-span-4" value={l.description} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} aria-label="Description" />
            <input className="input col-span-2" type="number" value={l.quantity} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, quantity: Number(e.target.value) } : x))} aria-label="Qty" />
            <input className="input col-span-2" type="number" value={l.unit_price} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, unit_price: Number(e.target.value) } : x))} aria-label="Price" />
            <select className="input col-span-2" value={l.tax_rate} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, tax_rate: Number(e.target.value) } : x))} aria-label="Rate">{[0, 5, 12, 18, 28].map((r) => <option key={r} value={r}>{r}%</option>)}</select>
            <input className="input col-span-1" type="number" value={l.discount_pct} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, discount_pct: Number(e.target.value) } : x))} aria-label="Discount %" title="Discount %" />
            <button className="btn-ghost col-span-1" onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1} aria-label="Remove"><Trash2 className="h-4 w-4" /></button>
          </div>))}
        <div className="mt-3 flex justify-between"><button className="btn-secondary btn-sm" onClick={() => setLines([...lines, { description: 'Item', quantity: 1, unit_price: 100, tax_rate: 18, discount_pct: 0 }])}><Plus className="h-3.5 w-3.5" />Line</button><button className="btn-primary" onClick={run}>Calculate</button></div>
      </Card>
      <Card title={res ? `Result · ${titleCase(res.supply_type)}` : 'Result'}>
        {!res ? <p className="text-sm text-slate-500">Same state codes ⇒ CGST + SGST; different ⇒ IGST. Rates restricted to configured slabs.</p> : (
          <div className="space-y-4 text-sm">
            <table className="min-w-full text-sm"><thead><tr className="text-left text-[11px] uppercase text-slate-400"><th>Rate</th><th className="text-right">Taxable</th><th className="text-right">CGST</th><th className="text-right">SGST</th><th className="text-right">IGST</th></tr></thead>
              <tbody>{res.by_rate.map((b: any) => <tr key={b.rate} className="border-t border-slate-100"><td className="py-1.5">{Number(b.rate)}%</td><td className="text-right">{money(Number(b.taxable_value))}</td><td className="text-right">{money(Number(b.cgst))}</td><td className="text-right">{money(Number(b.sgst))}</td><td className="text-right">{money(Number(b.igst))}</td></tr>)}</tbody></table>
            <dl className="space-y-1 border-t border-slate-200 pt-3">
              {[['Taxable value', res.taxable_total], ['Total tax', res.tax_total], ['Grand total', res.grand_total]].map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-slate-500">{k}</dt><dd className="font-semibold">{money(Number(v))}</dd></div>)}
            </dl>
          </div>)}
      </Card>
    </div>
  );
}

function ReportsInner() {
  const sp = useSearchParams();
  const [tab, setTab] = useState(sp.get('tab') ?? 'overview');
  const today = new Date().toISOString().slice(0, 10);
  const inv = useReport('/reports/inventory-valuation', {}, tab === 'inventory');
  const mv = useReport('/reports/stock-movements', { from: yearAgo(), to: today }, tab === 'movements');
  const ar = useReport('/reports/receivables', {}, tab === 'receivables');
  const ap = useReport('/reports/payables', {}, tab === 'payables');
  const vp = useReport('/reports/vendor-performance', {}, tab === 'vendors');
  const ls = useReport('/reports/low-stock', {}, tab === 'lowstock');
  return (
    <>
      <PageHeader title="Reports & analytics" subtitle="Consolidated finance, inventory, procurement and sales analytics from the FastAPI service. Every report is deterministic and exportable." />
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'overview' && <Overview />}
      {tab === 'sales' && <Grouped path="/reports/sales" groups={['month', 'product', 'customer', 'day']} chartKey="revenue" />}
      {tab === 'purchases' && <Grouped path="/reports/purchases" groups={['month', 'vendor', 'product']} chartKey="total" />}
      {tab === 'inventory' && <Loader q={inv}>{(d) => <ReportTable data={d} path="/reports/inventory-valuation" />}</Loader>}
      {tab === 'movements' && <Loader q={mv}>{(d) => <ReportTable data={d} path="/reports/stock-movements" params={{ from: yearAgo(), to: today }} />}</Loader>}
      {tab === 'receivables' && <Loader q={ar}>{(d) => <ReportTable data={d} path="/reports/receivables" />}</Loader>}
      {tab === 'payables' && <Loader q={ap}>{(d) => <ReportTable data={d} path="/reports/payables" />}</Loader>}
      {tab === 'vendors' && <Loader q={vp}>{(d) => <ReportTable data={d} path="/reports/vendor-performance" />}</Loader>}
      {tab === 'lowstock' && <Loader q={ls}>{(d) => <ReportTable data={d} path="/reports/low-stock" />}</Loader>}
      {tab === 'recon' && <Recon />}
      {tab === 'tax' && <TaxCalculator />}
    </>
  );
}

export default function ReportsPage() { return <Suspense><ReportsInner /></Suspense>; }
