'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  LayoutDashboard, Truck, Package, Boxes, ScrollText, ShoppingCart, ClipboardCheck, PackageCheck, Receipt, Wallet, Landmark, BookOpen,
  BarChart3, ShieldCheck, Siren, Plug, Users, Bell, Search, LogOut, Menu, X, ChevronRight, Building2, Contact,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { api } from '@/lib/api';
import { moneyCompact } from '@/lib/format';

interface NavItem { href: string; label: string; icon: any; perms: string[] }
const NAV: { section: string; items: NavItem[] }[] = [
  { section: 'Overview', items: [{ href: '/', label: 'Dashboard', icon: LayoutDashboard, perms: ['dashboard:view'] }] },
  { section: 'Procurement', items: [
    { href: '/vendors', label: 'Vendors', icon: Truck, perms: ['vendor:read'] },
    { href: '/purchase-orders', label: 'Purchase Orders', icon: ShoppingCart, perms: ['po:read'] },
    { href: '/approvals', label: 'Approvals', icon: ClipboardCheck, perms: ['po:approve', 'po:read'] },
    { href: '/goods-receipts', label: 'Goods Receipts', icon: PackageCheck, perms: ['po:read'] },
  ] },
  { section: 'Inventory', items: [
    { href: '/products', label: 'Products', icon: Package, perms: ['product:read'] },
    { href: '/inventory', label: 'Stock Levels', icon: Boxes, perms: ['inventory:read'] },
    { href: '/inventory/ledger', label: 'Stock Ledger', icon: ScrollText, perms: ['inventory:read'] },
  ] },
  { section: 'Sales', items: [
    { href: '/customers', label: 'Customers', icon: Contact, perms: ['customer:read'] },
    { href: '/sales-orders', label: 'Sales Orders', icon: Building2, perms: ['so:read'] },
  ] },
  { section: 'Finance', items: [
    { href: '/invoices', label: 'Invoices', icon: Receipt, perms: ['invoice:read'] },
    { href: '/payments', label: 'Payments', icon: Wallet, perms: ['payment:read'] },
    { href: '/finance', label: 'Accounts & Periods', icon: Landmark, perms: ['finance:read'] },
    { href: '/finance/journals', label: 'Journal Entries', icon: BookOpen, perms: ['finance:read'] },
    { href: '/reports', label: 'Reports & Analytics', icon: BarChart3, perms: ['report:view'] },
  ] },
  { section: 'Administration', items: [
    { href: '/audit', label: 'Audit Trail', icon: ShieldCheck, perms: ['audit:read'] },
    { href: '/admin/integrations', label: 'Integrations', icon: Plug, perms: ['integration:manage'] },
    { href: '/admin/users', label: 'Users & Roles', icon: Users, perms: ['user:read'] },
    { href: '/admin/incidents', label: 'Incident Lab', icon: Siren, perms: ['incident:manage'] },
  ] },
];

const LABELS: Record<string, string> = {
  'purchase-orders': 'Purchase Orders', 'sales-orders': 'Sales Orders', 'goods-receipts': 'Goods Receipts', inventory: 'Inventory', ledger: 'Stock Ledger',
  vendors: 'Vendors', customers: 'Customers', products: 'Products', invoices: 'Invoices', payments: 'Payments', finance: 'Finance', journals: 'Journal Entries',
  reports: 'Reports', audit: 'Audit Trail', admin: 'Administration', incidents: 'Incident Lab', integrations: 'Integrations', users: 'Users & Roles',
  approvals: 'Approvals', new: 'New', edit: 'Edit', purchase: 'Vendor Invoice', search: 'Search',
};

function Breadcrumbs() {
  const path = usePathname();
  const parts = path.split('/').filter(Boolean);
  return (
    <nav aria-label="Breadcrumb" className="hidden items-center gap-1 text-sm text-slate-500 md:flex">
      <Link href="/" className="hover:text-slate-800">Home</Link>
      {parts.map((p, i) => (
        <span key={i} className="flex items-center gap-1">
          <ChevronRight className="h-3.5 w-3.5 text-slate-300" />
          {i === parts.length - 1 ? <span className="font-medium text-slate-800">{LABELS[p] ?? `#${p}`}</span>
            : <Link href={'/' + parts.slice(0, i + 1).join('/')} className="hover:text-slate-800">{LABELS[p] ?? `#${p}`}</Link>}
        </span>
      ))}
    </nav>
  );
}

function NotificationsBell() {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { data } = useQuery({ queryKey: ['/dashboard', 'bell'], queryFn: () => api.get('/dashboard').then((r) => r.data), enabled: can('dashboard:view'), refetchInterval: 60_000 });
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const items = [
    can('po:approve') && data?.kpis.pending_approvals > 0 && { href: '/approvals', text: `${data.kpis.pending_approvals} purchase order(s) awaiting approval (${moneyCompact(data.kpis.pending_approval_value)})`, tone: 'amber' },
    data?.kpis.low_stock_count > 0 && { href: '/inventory?lowStock=true', text: `${data.kpis.low_stock_count} product(s) at or below reorder level`, tone: 'rose' },
    can('invoice:read') && data?.kpis.overdue_invoices > 0 && { href: '/invoices?status=OVERDUE', text: `${data.kpis.overdue_invoices} overdue invoice(s)`, tone: 'rose' },
  ].filter(Boolean) as { href: string; text: string; tone: string }[];
  return (
    <div className="relative" ref={ref}>
      <button className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Notifications" onClick={() => setOpen((o) => !o)}>
        <Bell className="h-5 w-5" />
        {items.length > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-white" />}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
          <p className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">Notifications</p>
          {items.length === 0 ? <p className="px-2 py-4 text-sm text-slate-500">You’re all caught up.</p> : items.map((it) => (
            <Link key={it.href} href={it.href} onClick={() => setOpen(false)} className="flex gap-2 rounded-lg px-2 py-2 text-sm text-slate-700 hover:bg-slate-50">
              <span className={clsx('mt-1.5 h-2 w-2 shrink-0 rounded-full', it.tone === 'amber' ? 'bg-amber-500' : 'bg-rose-500')} />{it.text}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout, can } = useAuth();
  const path = usePathname();
  const router = useRouter();
  const [mobile, setMobile] = useState(false);
  const [q, setQ] = useState('');
  useEffect(() => setMobile(false), [path]);
  const isActive = (href: string) => (href === '/' ? path === '/' : path === href || (path.startsWith(href + '/') && !NAV.flatMap((s) => s.items).some((i) => i.href !== href && i.href.startsWith(href) && path.startsWith(i.href))));

  const sidebar = (
    <aside className="flex h-full w-64 flex-col bg-navy-900 text-slate-300">
      <div className="flex items-center gap-2.5 px-5 py-5">
        <div className="grid h-9 w-9 place-items-center rounded-lg bg-gradient-to-br from-brand-500 to-indigo-600 text-sm font-bold text-white shadow-lg shadow-brand-600/30">EX</div>
        <div>
          <p className="text-[15px] font-semibold leading-tight text-white">EnterpriseX</p>
          <p className="text-[10.5px] leading-tight text-slate-400">Integrated ERP System</p>
        </div>
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-6 pt-2" aria-label="Main">
        {NAV.map((s) => {
          const visible = s.items.filter((i) => can(...i.perms));
          if (!visible.length) return null;
          return (
            <div key={s.section}>
              <p className="mb-1.5 px-3 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">{s.section}</p>
              {visible.map((i) => (
                <Link key={i.href} href={i.href} className={clsx('mb-0.5 flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium transition',
                  isActive(i.href) ? 'bg-brand-600/15 text-white ring-1 ring-inset ring-brand-500/30' : 'hover:bg-white/5 hover:text-white')}>
                  <i.icon className={clsx('h-4 w-4', isActive(i.href) ? 'text-brand-400' : 'text-slate-500')} />{i.label}
                </Link>
              ))}
            </div>
          );
        })}
      </nav>
      <div className="border-t border-white/5 p-3">
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <div className="grid h-8 w-8 place-items-center rounded-full bg-slate-700 text-xs font-semibold text-white">{user?.fullName.split(' ').map((x) => x[0]).join('').slice(0, 2)}</div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-white">{user?.fullName}</p>
            <p className="truncate text-[11px] text-slate-400">{user?.roleName}</p>
          </div>
          <button onClick={logout} aria-label="Log out" title="Log out" className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"><LogOut className="h-4 w-4" /></button>
        </div>
      </div>
    </aside>
  );

  return (
    <div className="flex min-h-screen">
      <div className="fixed inset-y-0 left-0 z-30 hidden lg:block">{sidebar}</div>
      {mobile && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setMobile(false)} />
          <div className="relative h-full w-64">{sidebar}</div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-4 border-b border-slate-200 bg-white/85 px-4 backdrop-blur md:px-8">
          <button className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden" aria-label="Open menu" onClick={() => setMobile(true)}>{mobile ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}</button>
          <Breadcrumbs />
          <form className="ml-auto hidden w-72 sm:block" onSubmit={(e) => { e.preventDefault(); if (q.trim()) router.push(`/search?q=${encodeURIComponent(q.trim())}`); }}>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className="input h-9 bg-slate-50 pl-9" placeholder="Search orders, invoices, vendors…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Global search" />
            </div>
          </form>
          <NotificationsBell />
          <div className="hidden items-center gap-2 border-l border-slate-200 pl-4 md:flex">
            <div className="text-right">
              <p className="text-[13px] font-medium leading-tight text-slate-800">{user?.fullName}</p>
              <p className="text-[11px] leading-tight text-slate-500">{user?.email}</p>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-7 md:px-8">{children}</main>
      </div>
    </div>
  );
}
