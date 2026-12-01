'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import { AlertTriangle, Inbox, Loader2, Search, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { titleCase } from '@/lib/format';

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const BADGE: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-700 ring-slate-200',
  PENDING_APPROVAL: 'bg-amber-50 text-amber-700 ring-amber-200',
  APPROVED: 'bg-sky-50 text-sky-700 ring-sky-200',
  ORDERED: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  PARTIALLY_RECEIVED: 'bg-violet-50 text-violet-700 ring-violet-200',
  RECEIVED: 'bg-teal-50 text-teal-700 ring-teal-200',
  CLOSED: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-700 ring-rose-200',
  CANCELLED: 'bg-slate-100 text-slate-500 ring-slate-200 line-through',
  CONFIRMED: 'bg-sky-50 text-sky-700 ring-sky-200',
  PROCESSING: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  FULFILLED: 'bg-teal-50 text-teal-700 ring-teal-200',
  INVOICED: 'bg-violet-50 text-violet-700 ring-violet-200',
  ISSUED: 'bg-sky-50 text-sky-700 ring-sky-200',
  PARTIALLY_PAID: 'bg-amber-50 text-amber-700 ring-amber-200',
  PAID: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  OVERDUE: 'bg-rose-50 text-rose-700 ring-rose-200',
  ACTIVE: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  INACTIVE: 'bg-slate-100 text-slate-500 ring-slate-200',
  OPEN: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  POSTED: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  REVERSED: 'bg-slate-100 text-slate-500 ring-slate-200',
  QUEUED: 'bg-amber-50 text-amber-700 ring-amber-200',
  SENT: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  FAILED: 'bg-rose-50 text-rose-700 ring-rose-200',
  SUCCESS: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  RETRY: 'bg-amber-50 text-amber-700 ring-amber-200',
  MATCHED: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  HIGH: 'bg-rose-50 text-rose-700 ring-rose-200',
  MEDIUM: 'bg-amber-50 text-amber-700 ring-amber-200',
  INCOMING: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  OUTGOING: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  PURCHASE_RECEIPT: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  SALES_SHIPMENT: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  ADJUSTMENT: 'bg-amber-50 text-amber-700 ring-amber-200',
  OPENING: 'bg-slate-100 text-slate-600 ring-slate-200',
  RETURN: 'bg-violet-50 text-violet-700 ring-violet-200',
};
export function StatusBadge({ status, className }: { status?: string | null; className?: string }) {
  if (!status) return null;
  return <span className={clsx('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset', BADGE[status] ?? 'bg-slate-100 text-slate-700 ring-slate-200', className)}>{titleCase(status)}</span>;
}

export function Card({ title, actions, children, className, bodyClass }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={clsx('card', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          {actions}
        </header>
      )}
      <div className={clsx(bodyClass ?? 'p-5')}>{children}</div>
    </section>
  );
}

export function KpiCard({ label, value, hint, icon, tone = 'brand', href }: { label: string; value: ReactNode; hint?: ReactNode; icon?: ReactNode; tone?: 'brand' | 'emerald' | 'amber' | 'rose' | 'violet'; href?: string }) {
  const tones = { brand: 'bg-brand-50 text-brand-600', emerald: 'bg-emerald-50 text-emerald-600', amber: 'bg-amber-50 text-amber-600', rose: 'bg-rose-50 text-rose-600', violet: 'bg-violet-50 text-violet-600' };
  const body = (
    <div className="card flex items-start justify-between gap-3 p-5 transition hover:border-slate-300">
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
        <p className="mt-2 truncate text-2xl font-semibold tracking-tight text-slate-900">{value}</p>
        {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      </div>
      {icon && <div className={clsx('rounded-lg p-2.5', tones[tone])}>{icon}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx('h-4 w-4 animate-spin', className)} aria-label="Loading" />;
}

export function LoadingBlock({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5" aria-busy="true">
      {Array.from({ length: rows }).map((_, i) => <div key={i} className="h-4 animate-pulse rounded bg-slate-100" style={{ width: `${90 - i * 8}%` }} />)}
    </div>
  );
}

export function EmptyState({ title = 'Nothing here yet', message, action }: { title?: string; message?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 rounded-full bg-slate-100 p-3"><Inbox className="h-6 w-6 text-slate-400" /></div>
      <p className="text-sm font-semibold text-slate-700">{title}</p>
      {message && <p className="mt-1 max-w-sm text-sm text-slate-500">{message}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const e = error as any;
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 rounded-full bg-rose-50 p-3"><AlertTriangle className="h-6 w-6 text-rose-500" /></div>
      <p className="text-sm font-semibold text-slate-700">{e?.status === 403 ? 'Access denied' : 'Something went wrong'}</p>
      <p className="mt-1 max-w-md text-sm text-slate-500">{e?.message ?? 'Unexpected error'}</p>
      {e?.requestId && <p className="mt-1 text-[11px] text-slate-400">Request ID: {e.requestId}</p>}
      {retry && <button className="btn-secondary mt-4" onClick={retry}>Try again</button>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; size?: 'md' | 'lg' | 'xl' }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-[8vh] backdrop-blur-[2px]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={clsx('w-full rounded-2xl bg-white shadow-2xl', size === 'md' ? 'max-w-lg' : size === 'lg' ? 'max-w-2xl' : 'max-w-4xl')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <button aria-label="Close" onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X className="h-5 w-5" /></button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3.5">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel = 'Confirm', tone = 'primary', busy, onConfirm, onClose, children }: {
  open: boolean; title: string; message: ReactNode; confirmLabel?: string; tone?: 'primary' | 'danger' | 'success'; busy?: boolean; onConfirm: () => void; onClose: () => void; children?: ReactNode;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<>
      <button className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
      <button className={tone === 'danger' ? 'btn-danger' : tone === 'success' ? 'btn-success' : 'btn-primary'} onClick={onConfirm} disabled={busy}>{busy && <Spinner />}{confirmLabel}</button>
    </>}>
      <div className="text-sm text-slate-600">{message}</div>
      {children && <div className="mt-4">{children}</div>}
    </Modal>
  );
}

export function Field({ label, error, children, hint }: { label: string; error?: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-rose-600">{error}</span> : hint ? <span className="mt-1 block text-xs text-slate-400">{hint}</span> : null}
    </label>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search…' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  useEffect(() => {
    const t = setTimeout(() => v !== value && onChange(v), 300);
    return () => clearTimeout(t);
  }, [v, value, onChange]);
  return (
    <div className="relative w-full max-w-xs">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input className="input pl-9" placeholder={placeholder} value={v} onChange={(e) => setV(e.target.value)} aria-label="Search" />
    </div>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: ReactNode }[]; value: string; onChange: (k: string) => void }) {
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={clsx('-mb-px whitespace-nowrap border-b-2 px-3.5 py-2.5 text-sm font-medium transition', value === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700')}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, totalPages, total, onPage }: { page: number; totalPages: number; total: number; onPage: (p: number) => void }) {
  return (
    <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
      <span>{total} record{total === 1 ? '' : 's'}</span>
      <div className="flex items-center gap-2">
        <button className="btn-secondary btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-3.5 w-3.5" /></button>
        <span>Page {page} of {totalPages}</span>
        <button className="btn-secondary btn-sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight className="h-3.5 w-3.5" /></button>
      </div>
    </div>
  );
}

export function DefList({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k}><dt className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{k}</dt><dd className="mt-0.5 text-sm text-slate-800">{v ?? '—'}</dd></div>
      ))}
    </dl>
  );
}

export function Forbidden() {
  return <div className="card"><ErrorState error={{ status: 403, message: 'Your role does not have access to this page.' }} /></div>;
}
