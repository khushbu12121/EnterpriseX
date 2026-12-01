'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQueries } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { money } from '@/lib/format';
import { Card, PageHeader, StatusBadge, LoadingBlock, EmptyState } from '@/components/ui';

const SOURCES = [
  { key: 'po', title: 'Purchase orders', path: '/purchase-orders', perm: 'po:read', href: (r: any) => `/purchase-orders/${r.id}`, label: (r: any) => r.po_number, sub: (r: any) => r.vendor_name, amt: (r: any) => r.total },
  { key: 'so', title: 'Sales orders', path: '/sales-orders', perm: 'so:read', href: (r: any) => `/sales-orders/${r.id}`, label: (r: any) => r.so_number, sub: (r: any) => r.customer_name, amt: (r: any) => r.total },
  { key: 'inv', title: 'Invoices', path: '/invoices', perm: 'invoice:read', href: (r: any) => `/invoices/${r.id}`, label: (r: any) => r.invoice_number, sub: (r: any) => r.party_name, amt: (r: any) => r.total, status: (r: any) => r.display_status },
  { key: 'ven', title: 'Vendors', path: '/vendors', perm: 'vendor:read', href: (r: any) => `/vendors/${r.id}`, label: (r: any) => r.code, sub: (r: any) => r.name },
  { key: 'prod', title: 'Products', path: '/products', perm: 'product:read', href: (r: any) => `/products/${r.id}`, label: (r: any) => r.sku, sub: (r: any) => r.name },
];

function SearchInner() {
  const q = useSearchParams().get('q') ?? '';
  const { can } = useAuth();
  const visible = SOURCES.filter((s) => can(s.perm));
  const results = useQueries({ queries: visible.map((s) => ({ queryKey: [s.path, 'search', q], queryFn: () => api.get(`${s.path}?search=${encodeURIComponent(q)}&pageSize=8`).then((r) => r.data) })) });
  return (
    <>
      <PageHeader title={`Search results for “${q}”`} subtitle="Across the modules your role can access." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {visible.map((s, i) => (
          <Card key={s.key} title={s.title} bodyClass="p-0">
            {results[i].isLoading ? <LoadingBlock rows={3} /> : !results[i].data?.length ? <EmptyState title="No matches" /> : (
              <ul className="divide-y divide-slate-100">{results[i].data.map((r: any) => (
                <li key={r.id}><Link href={s.href(r)} className="flex items-center justify-between px-5 py-2.5 hover:bg-slate-50">
                  <span><span className="font-mono text-xs font-medium">{s.label(r)}</span> <span className="text-sm text-slate-600">{s.sub(r)}</span></span>
                  <span className="flex items-center gap-2">{s.amt && <span className="text-sm tabular-nums">{money(s.amt(r))}</span>}{(s.status?.(r) ?? r.status) && <StatusBadge status={s.status?.(r) ?? r.status} />}</span>
                </Link></li>))}</ul>)}
          </Card>))}
      </div>
    </>
  );
}
export default function SearchPage() { return <Suspense><SearchInner /></Suspense>; }
