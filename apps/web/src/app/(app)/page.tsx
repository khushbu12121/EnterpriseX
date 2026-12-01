'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { IndianRupee, ShoppingCart, Boxes, FileWarning, ClipboardCheck, AlertTriangle, Wallet, TrendingUp } from 'lucide-react';
import { api } from '@/lib/api';
import { money, moneyCompact, dateTime, titleCase, num } from '@/lib/format';
import { useAuth } from '@/lib/auth';
import { Card, ErrorState, KpiCard, LoadingBlock, PageHeader, StatusBadge, EmptyState } from '@/components/ui';

const COLORS = ['#2563eb', '#7c3aed', '#0891b2', '#059669', '#d97706', '#e11d48'];
const monthLabel = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short' });

export default function Dashboard() {
  const { user, can } = useAuth();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['/dashboard'], queryFn: () => api.get('/dashboard').then((r) => r.data) });
  if (!can('dashboard:view')) return null;
  if (error) return <ErrorState error={error} retry={refetch} />;
  if (isLoading || !data) return <div className="card"><LoadingBlock rows={10} /></div>;
  const k = data.kpis;
  const trend = data.salesTrend.map((s: any, i: number) => ({ month: monthLabel(s.month), revenue: s.revenue, purchases: data.procurementTrend[i]?.purchases ?? 0 }));
  return (
    <>
      <PageHeader title={`Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}, ${user?.fullName.split(' ')[0]}`}
        subtitle="Executive overview across procurement, inventory, sales and finance — live from the ERP ledger." />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Total revenue" value={moneyCompact(k.total_revenue)} hint="Invoiced sales (excl. tax)" icon={<IndianRupee className="h-5 w-5" />} href="/reports" />
        <KpiCard label="Total purchases" value={moneyCompact(k.total_purchases)} hint="Approved purchase orders" icon={<ShoppingCart className="h-5 w-5" />} tone="violet" href="/purchase-orders" />
        <KpiCard label="Inventory value" value={moneyCompact(k.inventory_value)} hint={`${num(k.units)} units on hand`} icon={<Boxes className="h-5 w-5" />} tone="emerald" href="/inventory" />
        <KpiCard label="Outstanding invoices" value={num(k.outstanding_invoices)} hint={<span className={k.overdue_invoices ? 'text-rose-600' : ''}>{k.overdue_invoices} overdue</span>} icon={<FileWarning className="h-5 w-5" />} tone="rose" href="/invoices" />
        <KpiCard label="Receivables" value={moneyCompact(k.receivables)} hint="Owed by customers" icon={<TrendingUp className="h-5 w-5" />} href="/reports?tab=receivables" />
        <KpiCard label="Payables" value={moneyCompact(k.payables)} hint="Owed to vendors" icon={<Wallet className="h-5 w-5" />} tone="violet" href="/reports?tab=payables" />
        <KpiCard label="Pending approvals" value={num(k.pending_approvals)} hint={moneyCompact(k.pending_approval_value) + ' awaiting decision'} icon={<ClipboardCheck className="h-5 w-5" />} tone="amber" href="/approvals" />
        <KpiCard label="Low-stock products" value={num(k.low_stock_count)} hint="At or below reorder level" icon={<AlertTriangle className="h-5 w-5" />} tone="rose" href="/inventory?lowStock=true" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card title="Sales vs procurement — last 6 months" className="xl:col-span-2">
          <div className="h-72">
            <ResponsiveContainer>
              <AreaChart data={trend} margin={{ left: 8, right: 8 }}>
                <defs>
                  <linearGradient id="gRev" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2563eb" stopOpacity={0.25} /><stop offset="100%" stopColor="#2563eb" stopOpacity={0} /></linearGradient>
                  <linearGradient id="gPur" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#7c3aed" stopOpacity={0.2} /><stop offset="100%" stopColor="#7c3aed" stopOpacity={0} /></linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#eef2f7" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => moneyCompact(v)} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={70} />
                <Tooltip formatter={(v: any, n: any) => [money(Number(v)), n === 'revenue' ? 'Sales revenue' : 'Purchases']} contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }} />
                <Area type="monotone" dataKey="revenue" stroke="#2563eb" strokeWidth={2} fill="url(#gRev)" />
                <Area type="monotone" dataKey="purchases" stroke="#7c3aed" strokeWidth={2} fill="url(#gPur)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 flex gap-5 text-xs text-slate-500"><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-brand-600" />Sales revenue</span><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-violet-600" />Purchases</span></div>
        </Card>
        <Card title="Inventory value by category">
          <div className="h-56">
            <ResponsiveContainer>
              <PieChart>
                <Pie data={data.inventoryByCategory} dataKey="value" nameKey="category" innerRadius={55} outerRadius={85} paddingAngle={2}>
                  {data.inventoryByCategory.map((_: any, i: number) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(v: any) => money(Number(v))} contentStyle={{ borderRadius: 10, fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="mt-2 space-y-1.5 text-xs">
            {data.inventoryByCategory.map((c: any, i: number) => (
              <li key={c.category} className="flex items-center justify-between"><span className="flex items-center gap-2 text-slate-600"><i className="h-2 w-2 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />{c.category}</span><span className="font-medium tabular-nums text-slate-800">{moneyCompact(c.value)}</span></li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card title="Recent transactions" className="xl:col-span-2" bodyClass="p-0">
          {data.recentTransactions.length === 0 ? <EmptyState title="No transactions yet" /> : (
            <ul className="divide-y divide-slate-100">
              {data.recentTransactions.map((t: any, i: number) => (
                <li key={i} className="flex items-center justify-between px-5 py-3">
                  <div className="flex items-center gap-3">
                    <span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-600">{t.ref}</span>
                    <span className="text-sm text-slate-700">{t.label}</span>
                  </div>
                  <div className="text-right"><p className="text-sm font-medium tabular-nums text-slate-900">{money(t.amount)}</p><p className="text-[11px] text-slate-400">{dateTime(t.created_at)}</p></div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Purchase orders by status">
          <div className="h-64">
            <ResponsiveContainer>
              <BarChart data={data.poStatus.map((s: any) => ({ ...s, label: titleCase(s.status) }))} layout="vertical" margin={{ left: 20 }}>
                <XAxis type="number" hide allowDecimals={false} />
                <YAxis type="category" dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} width={120} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 10, fontSize: 12 }} />
                <Bar dataKey="count" fill="#2563eb" radius={[0, 6, 6, 0]} barSize={14} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title="Low-stock alerts" actions={<Link href="/inventory?lowStock=true" className="text-xs font-medium text-brand-600 hover:underline">View all</Link>} bodyClass="p-0">
          {data.lowStock.length === 0 ? <EmptyState title="Stock levels healthy" message="No products are at or below their reorder level." /> : (
            <table className="min-w-full divide-y divide-slate-100"><thead className="bg-slate-50/70"><tr><th className="th">SKU</th><th className="th">Product</th><th className="th text-right">On hand</th><th className="th text-right">Reorder at</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{data.lowStock.map((p: any) => (
                <tr key={p.id}><td className="td font-mono text-xs"><Link className="text-brand-700 hover:underline" href={`/products/${p.id}`}>{p.sku}</Link></td><td className="td max-w-[220px] truncate">{p.name}</td>
                  <td className="td text-right font-semibold text-rose-600">{num(p.current_stock)}</td><td className="td text-right">{num(p.reorder_level)}</td></tr>))}
              </tbody></table>
          )}
        </Card>
        <Card title="Recent audit activity" actions={can('audit:read') && <Link href="/audit" className="text-xs font-medium text-brand-600 hover:underline">Open audit trail</Link>} bodyClass="p-0">
          <ul className="divide-y divide-slate-100">
            {data.recentAudit.map((a: any) => (
              <li key={a.id} className="flex items-center justify-between px-5 py-2.5">
                <div className="flex items-center gap-2"><StatusBadge status={a.action} /><span className="text-xs text-slate-500">{titleCase(a.entity_type)} {a.entity_id && `#${a.entity_id}`}</span></div>
                <div className="text-right text-[11px] text-slate-500">{a.user_name ?? 'System'} · {dateTime(a.created_at)}</div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
