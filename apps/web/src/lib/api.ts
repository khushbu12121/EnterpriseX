'use client';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
export const ANALYTICS_URL = process.env.NEXT_PUBLIC_ANALYTICS_URL ?? 'http://localhost:8000';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown, public requestId?: string) {
    super(message);
  }
}

export interface Paged<T> { data: T[]; meta: { page: number; pageSize: number; total: number; totalPages: number; [k: string]: unknown } }

const TOKEN_KEY = 'ex_access', REFRESH_KEY = 'ex_refresh';
export const tokens = {
  get access() { return typeof window === 'undefined' ? null : localStorage.getItem(TOKEN_KEY); },
  get refresh() { return typeof window === 'undefined' ? null : localStorage.getItem(REFRESH_KEY); },
  set(a: string, r: string) { localStorage.setItem(TOKEN_KEY, a); localStorage.setItem(REFRESH_KEY, r); },
  clear() { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(REFRESH_KEY); },
};

let refreshing: Promise<boolean> | null = null;
async function tryRefresh(): Promise<boolean> {
  const rt = tokens.refresh;
  if (!rt) return false;
  refreshing ??= fetch(`${API_URL}/api/v1/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: rt }) })
    .then(async (r) => {
      if (!r.ok) return false;
      const j = await r.json();
      tokens.set(j.data.accessToken, j.data.refreshToken);
      return true;
    })
    .catch(() => false)
    .finally(() => { setTimeout(() => (refreshing = null), 0); });
  return refreshing;
}

export const onSessionExpired = { handler: () => {} };

async function request<T>(base: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}, retried = false): Promise<T> {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(isForm || body === undefined ? {} : { 'content-type': 'application/json' }), ...(tokens.access ? { authorization: `Bearer ${tokens.access}` } : {}), ...headers },
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
  }).catch(() => { throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check that the backend is running.'); });
  if (res.status === 401 && !retried && !path.includes('/auth/login')) {
    if (await tryRefresh()) return request<T>(base, method, path, body, headers, true);
    tokens.clear();
    onSessionExpired.handler();
  }
  const ct = res.headers.get('content-type') ?? '';
  if (ct.includes('text/csv')) {
    if (!res.ok) throw new ApiError(res.status, 'ERROR', 'Export failed');
    return (await res.text()) as unknown as T;
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = json.error ?? {};
    throw new ApiError(res.status, e.code ?? 'ERROR', e.message ?? `Request failed (${res.status})`, e.details, json.requestId);
  }
  return json as T;
}

/** Express business API — returns the full envelope {success,data,meta}. */
export const api = {
  get: <T = any>(path: string) => request<T>(API_URL, 'GET', `/api/v1${path}`),
  post: <T = any>(path: string, body?: unknown, headers?: Record<string, string>) => request<T>(API_URL, 'POST', `/api/v1${path}`, body ?? {}, headers),
  put: <T = any>(path: string, body?: unknown) => request<T>(API_URL, 'PUT', `/api/v1${path}`, body),
  patch: <T = any>(path: string, body?: unknown) => request<T>(API_URL, 'PATCH', `/api/v1${path}`, body),
  upload: <T = any>(path: string, form: FormData) => request<T>(API_URL, 'POST', `/api/v1${path}`, form),
  text: (path: string) => request<string>(API_URL, 'GET', `/api/v1${path}`),
};

/** FastAPI finance & analytics service (separate API boundary). */
export const analytics = {
  get: <T = any>(path: string) => request<T>(ANALYTICS_URL, 'GET', path),
  post: <T = any>(path: string, body: unknown) => request<T>(ANALYTICS_URL, 'POST', path, body),
};

export const idempotencyKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function qs(params: Record<string, unknown>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
}

export function downloadText(content: string, filename: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
