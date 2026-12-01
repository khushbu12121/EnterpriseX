'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ShieldCheck, BarChart3, Boxes } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Spinner } from '@/components/ui';

const schema = z.object({ email: z.string().email('Enter a valid email'), password: z.string().min(1, 'Password is required') });
const DEMO = [
  ['admin@enterprisex.local', 'ERP Administrator'], ['procurement@enterprisex.local', 'Procurement Officer'], ['manager@enterprisex.local', 'Department Manager'],
  ['warehouse@enterprisex.local', 'Warehouse Operator'], ['sales@enterprisex.local', 'Sales User'], ['finance@enterprisex.local', 'Finance Officer'],
];

function LoginForm() {
  const { login } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [err, setErr] = useState<string | null>(params.get('expired') ? 'Your session expired. Please sign in again.' : null);
  const { register, handleSubmit, setValue, formState: { errors, isSubmitting } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const submit = handleSubmit(async (v) => {
    setErr(null);
    try { await login(v.email, v.password); router.replace('/'); } catch (e: any) { setErr(e.message); }
  });
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-navy-900 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-brand-600/20 blur-3xl" />
        <div className="absolute -bottom-32 -left-20 h-96 w-96 rounded-full bg-indigo-600/20 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-indigo-600 font-bold">EX</div>
          <div><p className="text-lg font-semibold">EnterpriseX</p><p className="text-xs text-slate-400">Integrated Enterprise Resource Planning System</p></div>
        </div>
        <div className="relative max-w-md">
          <h1 className="text-3xl font-semibold leading-tight">Procurement, inventory, sales and finance — in one consistent ledger.</h1>
          <ul className="mt-8 space-y-4 text-sm text-slate-300">
            <li className="flex gap-3"><Boxes className="h-5 w-5 text-brand-400" />Every stock change is an auditable ledger movement</li>
            <li className="flex gap-3"><ShieldCheck className="h-5 w-5 text-brand-400" />Server-side approvals, limits and segregation of duties</li>
            <li className="flex gap-3"><BarChart3 className="h-5 w-5 text-brand-400" />Balanced double-entry journals for every business event</li>
          </ul>
        </div>
        <p className="relative text-xs text-slate-500">Assessment build · synthetic data only</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <h2 className="text-2xl font-semibold text-slate-900">Sign in</h2>
          <p className="mt-1 text-sm text-slate-500">Use one of the demo accounts below.</p>
          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            <label className="block"><span className="label">Email</span><input className="input" type="email" autoComplete="username" {...register('email')} />
              {errors.email && <span className="mt-1 block text-xs text-rose-600">{errors.email.message}</span>}</label>
            <label className="block"><span className="label">Password</span><input className="input" type="password" autoComplete="current-password" {...register('password')} />
              {errors.password && <span className="mt-1 block text-xs text-rose-600">{errors.password.message}</span>}</label>
            {err && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
            <button className="btn-primary w-full py-2.5" disabled={isSubmitting}>{isSubmitting && <Spinner />}Sign in</button>
          </form>
          <div className="mt-8">
            <p className="label">Demo accounts · password <code className="rounded bg-slate-100 px-1 normal-case">Password@123</code></p>
            <div className="mt-2 grid gap-1.5">
              {DEMO.map(([email, role]) => (
                <button key={email} type="button" className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left text-xs hover:border-brand-300 hover:bg-brand-50/50"
                  onClick={() => { setValue('email', email); setValue('password', 'Password@123'); }}>
                  <span className="font-medium text-slate-700">{role}</span><span className="text-slate-400">{email}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return <Suspense><LoginForm /></Suspense>;
}
