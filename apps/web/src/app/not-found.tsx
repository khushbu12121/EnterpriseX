import Link from 'next/link';
export default function NotFound() {
  return <div className="grid min-h-screen place-items-center"><div className="text-center"><p className="text-5xl font-bold text-slate-300">404</p><p className="mt-2 text-slate-600">Page not found</p><Link href="/" className="btn-primary mt-6">Back to dashboard</Link></div></div>;
}
