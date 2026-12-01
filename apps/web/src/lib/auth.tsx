'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { api, tokens, onSessionExpired } from './api';

export interface User {
  id: number; email: string; fullName: string; role: string; roleName: string;
  departmentId: number | null; warehouseId: number | null; approvalLimit: number; permissions: string[];
}

interface AuthCtx { user: User | null; loading: boolean; login: (email: string, password: string) => Promise<void>; logout: () => Promise<void>; can: (...perms: string[]) => boolean }
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  useEffect(() => {
    onSessionExpired.handler = () => { setUser(null); router.replace('/login?expired=1'); };
    if (!tokens.access) { setLoading(false); return; }
    api.get('/auth/me').then((r) => setUser(r.data)).catch(() => tokens.clear()).finally(() => setLoading(false));
  }, [router]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api.post('/auth/login', { email, password });
    tokens.set(r.data.accessToken, r.data.refreshToken);
    setUser(r.data.user);
  }, []);

  const logout = useCallback(async () => {
    await api.post('/auth/logout', { refreshToken: tokens.refresh ?? undefined }).catch(() => undefined);
    tokens.clear();
    setUser(null);
    router.replace('/login');
  }, [router]);

  const can = useCallback((...perms: string[]) => !!user && perms.some((p) => user.permissions.includes(p)), [user]);

  return <Ctx.Provider value={{ user, loading, login, logout, can }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
