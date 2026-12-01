'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { EmptyState, ErrorState, LoadingBlock, Pagination } from './ui';

export interface Column<T> { key: string; header: ReactNode; render?: (row: T) => ReactNode; align?: 'left' | 'right' | 'center'; className?: string }

export function DataTable<T extends Record<string, any>>({ columns, rows, loading, error, retry, emptyTitle, emptyMessage, emptyAction, rowHref, meta, onPage, rowKey = 'id', dense }: {
  columns: Column<T>[]; rows?: T[]; loading?: boolean; error?: unknown; retry?: () => void; emptyTitle?: string; emptyMessage?: string; emptyAction?: ReactNode;
  rowHref?: (row: T) => string | undefined; meta?: { page: number; totalPages: number; total: number }; onPage?: (p: number) => void; rowKey?: string; dense?: boolean;
}) {
  const router = useRouter();
  if (error) return <ErrorState error={error} retry={retry} />;
  if (loading && !rows) return <LoadingBlock rows={6} />;
  if (!rows?.length) return <EmptyState title={emptyTitle ?? 'No records found'} message={emptyMessage ?? 'Try adjusting your search or filters.'} action={emptyAction} />;
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-100">
          <thead className="bg-slate-50/70">
            <tr>{columns.map((c) => <th key={c.key} scope="col" className={clsx('th', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center')}>{c.header}</th>)}</tr>
          </thead>
          <tbody className={clsx('divide-y divide-slate-100 bg-white', loading && 'opacity-60')}>
            {rows.map((r, i) => {
              const href = rowHref?.(r);
              return (
                <tr key={r[rowKey] ?? i} className={clsx(href && 'cursor-pointer hover:bg-brand-50/40')} onClick={href ? () => router.push(href) : undefined}
                  onKeyDown={href ? (e) => e.key === 'Enter' && router.push(href) : undefined} tabIndex={href ? 0 : undefined}>
                  {columns.map((c) => (
                    <td key={c.key} className={clsx('td', dense && 'py-2', c.align === 'right' && 'text-right tabular-nums', c.align === 'center' && 'text-center', c.className)}>
                      {c.render ? c.render(r) : (r[c.key] ?? '—')}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {meta && onPage && <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={onPage} />}
    </div>
  );
}
