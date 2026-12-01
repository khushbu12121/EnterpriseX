'use client';

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';
import clsx from 'clsx';

type Kind = 'success' | 'error' | 'info';
interface Toast { id: number; kind: Kind; title: string; message?: string }
const Ctx = createContext<(kind: Kind, title: string, message?: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((kind: Kind, title: string, message?: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, kind, title, message }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'error' ? 7000 : 4000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-[100] flex w-96 flex-col gap-2" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={clsx('flex gap-3 rounded-xl border bg-white p-3.5 shadow-lg', t.kind === 'error' ? 'border-rose-200' : t.kind === 'success' ? 'border-emerald-200' : 'border-slate-200')}>
            {t.kind === 'success' ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" /> : t.kind === 'error' ? <AlertTriangle className="h-5 w-5 shrink-0 text-rose-600" /> : <Info className="h-5 w-5 shrink-0 text-brand-600" />}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-800">{t.title}</p>
              {t.message && <p className="mt-0.5 break-words text-xs text-slate-500">{t.message}</p>}
            </div>
            <button aria-label="Dismiss" onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))} className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast() {
  const push = useContext(Ctx);
  return {
    success: (title: string, message?: string) => push('success', title, message),
    error: (title: string, err?: unknown) => {
      const e = err as any;
      let msg = e?.message as string | undefined;
      const d = e?.details;
      if (Array.isArray(d) && d.length && d[0]?.message) msg += ': ' + d.map((x: any) => (x.path ? `${x.path} ${x.message}` : x.message)).join('; ');
      else if (d?.mismatches) msg += ': ' + d.mismatches.map((m: any) => `${m.sku} ${m.issue.toLowerCase()} mismatch`).join(', ');
      else if (d?.shortages) msg += ': ' + d.shortages.map((s: any) => `${s.sku} (available ${s.available})`).join(', ');
      push('error', title, msg);
    },
    info: (title: string, message?: string) => push('info', title, message),
  };
}
