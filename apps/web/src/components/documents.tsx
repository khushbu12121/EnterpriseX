'use client';

import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Paperclip, Download } from 'lucide-react';
import { api, API_URL, tokens } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { dateTime } from '@/lib/format';
import { Card, Spinner } from './ui';

export function Documents({ entityType, entityId }: { entityType: string; entityId: number }) {
  const input = useRef<HTMLInputElement>(null);
  const key = `/integrations/documents?entityType=${entityType}&entityId=${entityId}`;
  const docs = useQuery({ queryKey: [key], queryFn: () => api.get(key).then((r) => r.data) });
  const upload = useAction((f: File) => { const fd = new FormData(); fd.append('entity_type', entityType); fd.append('entity_id', String(entityId)); fd.append('file', f); return api.upload('/integrations/documents', fd); },
    { success: (r) => (r.data.duplicate ? 'Identical file already attached' : 'Document uploaded'), error: 'Upload failed', invalidate: ['/integrations/documents'] });
  const download = async (d: any) => {
    const r = await fetch(`${API_URL}/api/v1/integrations/documents/${d.id}/download`, { headers: { authorization: `Bearer ${tokens.access}` } });
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a'); a.href = url; a.download = d.file_name; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <Card title="Attachments" actions={<>
      <input ref={input} type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg,.csv,.txt" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} />
      <button className="btn-secondary btn-sm" onClick={() => input.current?.click()} disabled={upload.isPending}>{upload.isPending ? <Spinner /> : <Paperclip className="h-3.5 w-3.5" />}Attach</button></>}>
      {!docs.data?.length ? <p className="text-sm text-slate-500">No documents attached. PDF, PNG, JPG, CSV up to 5 MB (stored by the local document-storage adapter).</p> : (
        <ul className="space-y-2">{docs.data.map((d: any) => (
          <li key={d.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <div><p className="font-medium text-slate-700">{d.file_name}</p><p className="text-[11px] text-slate-400">{(d.size_bytes / 1024).toFixed(1)} KB · {d.uploaded_by_name} · {dateTime(d.created_at)}</p></div>
            <button className="btn-ghost btn-sm" onClick={() => download(d)} aria-label="Download"><Download className="h-4 w-4" /></button>
          </li>))}</ul>
      )}
    </Card>
  );
}
