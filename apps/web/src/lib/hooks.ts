'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { api, qs, type Paged } from './api';
import { useToast } from '@/components/toast';

/** Paginated list with search/filters backed by TanStack Query. */
export function useList<T = any>(path: string, initial: Record<string, unknown> = {}, opts: { enabled?: boolean } = {}) {
  const [params, setParams] = useState<Record<string, unknown>>({ page: 1, pageSize: 15, ...initial });
  const query = useQuery({
    queryKey: [path, params],
    queryFn: () => api.get<Paged<T>>(`${path}${qs(params)}`),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
  });
  const set = (patch: Record<string, unknown>) => setParams((p) => ({ ...p, page: 1, ...patch }));
  return { ...query, rows: query.data?.data, meta: query.data?.meta, params, set, setPage: (page: number) => setParams((p) => ({ ...p, page })) };
}

export function useOne<T = any>(path: string | null) {
  return useQuery({ queryKey: [path], queryFn: () => api.get<{ data: T }>(path!).then((r) => r.data), enabled: !!path });
}

/** Mutation with toast feedback + cache invalidation. */
export function useAction<TVars = any>(fn: (v: TVars) => Promise<any>, { success, error = 'Action failed', invalidate = [] as string[], onSuccess }: { success?: string | ((r: any) => string); error?: string; invalidate?: string[]; onSuccess?: (r: any) => void } = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      if (success) toast.success(typeof success === 'function' ? success(r) : success);
      invalidate.forEach((k) => qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith(k) }));
      onSuccess?.(r);
    },
    onError: (e) => toast.error(error, e),
  });
}
