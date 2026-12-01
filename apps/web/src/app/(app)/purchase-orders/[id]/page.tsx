'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import clsx from 'clsx';
import { Check, X, Send, PackageCheck, FileText, Pencil, Ban, ArrowUpRight, CheckCircle2, Circle, XCircle } from 'lucide-react';
import { api, idempotencyKey } from '@/lib/api';
import { useAction, useOne } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, date, dateTime, titleCase, todayIso } from '@/lib/format';
import { Card, ConfirmDialog, DefList, ErrorState, Field, LoadingBlock, Modal, PageHeader, Spinner, StatusBadge } from '@/components/ui';
import { DataTable } from '@/components/table';
import { Documents } from '@/components/documents';

const FLOW = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'];

function Lifecycle({ status }: { status: string }) {
  const idx = FLOW.indexOf(status);
  const terminal = status === 'REJECTED' || status === 'CANCELLED';
  return (
    <ol className="flex flex-wrap items-center gap-y-2">
      {FLOW.map((s, i) => {
        const done = !terminal && i < idx, cur = s === status;
        return (
          <li key={s} className="flex items-center">
            <span className={clsx('flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium', cur ? 'bg-brand-600 text-white' : done ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-slate-400')}>
              {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}{titleCase(s)}
            </span>
            {i < FLOW.length - 1 && <span className={clsx('mx-1 h-px w-5', done ? 'bg-brand-300' : 'bg-slate-200')} />}
          </li>
        );
      })}
      {terminal && <li className="ml-3"><span className="flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-1 text-xs font-medium text-white"><XCircle className="h-3.5 w-3.5" />{titleCase(status)}</span></li>}
    </ol>
  );
}

export default function PurchaseOrderDetail() {
  const { id } = useParams<{ id: string }>();
  const { user, can } = useAuth();
  const { data: po, isLoading, error, refetch } = useOne(`/purchase-orders/${id}`);
  const [modal, setModal] = useState<null | 'approve' | 'reject' | 'cancel' | 'submit' | 'send' | 'receive' | 'invoice'>(null);
  const [text, setText] = useState('');
  const inv = ['/purchase-orders', '/dashboard', '/approvals', '/inventory', '/goods-receipts', '/invoices', '/products'];
  const close = () => { setModal(null); setText(''); };
  const act = useAction(({ path, body, headers }: { path: string; body?: any; headers?: any }) => api.post(`/purchase-orders/${id}/${path}`, body, headers), {
    success: (r) => r.data?.replayed ? 'Already recorded — duplicate submission ignored' : `Purchase order ${titleCase(r.data?.status ?? r.data?.purchaseOrder?.status ?? 'updated').toLowerCase()}`,
    error: 'Action rejected by the server', invalidate: inv, onSuccess: close,
  });
  if (error) return <ErrorState error={error} retry={refetch} />;
  if (isLoading || !po) return <div className="card"><LoadingBlock rows={8} /></div>;
  const s = po.status;
  const mine = po.created_by === user?.id;
  const withinLimit = (user?.approvalLimit ?? 0) >= po.total;
  return (
    <>
      <PageHeader title={po.po_number} subtitle={<span className="flex items-center gap-2"><StatusBadge status={s} /><span>{po.vendor_name}</span><span>·</span><span>{money(po.total)}</span></span>}
        actions={<>
          {['DRAFT', 'REJECTED'].includes(s) && can('po:create') && <Link href={`/purchase-orders/${id}/edit`} className="btn-secondary"><Pencil className="h-4 w-4" />{s === 'REJECTED' ? 'Revise' : 'Edit'}</Link>}
          {s === 'DRAFT' && can('po:create') && <button className="btn-primary" onClick={() => setModal('submit')}><Send className="h-4 w-4" />Submit for approval</button>}
          {s === 'PENDING_APPROVAL' && can('po:approve') && <>
            <button className="btn-danger" onClick={() => setModal('reject')}><X className="h-4 w-4" />Reject</button>
            <button className="btn-success" onClick={() => setModal('approve')}><Check className="h-4 w-4" />Approve</button></>}
          {s === 'APPROVED' && can('po:send') && <button className="btn-secondary" onClick={() => setModal('send')}><Send className="h-4 w-4" />Send to vendor</button>}
          {['APPROVED', 'ORDERED', 'PARTIALLY_RECEIVED'].includes(s) && can('grn:create') && (!user?.warehouseId || user.warehouseId === po.warehouse_id) && <button className="btn-primary" onClick={() => setModal('receive')}><PackageCheck className="h-4 w-4" />Receive goods</button>}
          {['PARTIALLY_RECEIVED', 'RECEIVED'].includes(s) && can('invoice:create_purchase') && po.items.some((i: any) => i.received_qty > i.invoiced_qty) &&
            <button className="btn-primary" onClick={() => setModal('invoice')}><FileText className="h-4 w-4" />Record vendor invoice</button>}
          {['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ORDERED'].includes(s) && can('po:create', 'po:approve') && po.items.every((i: any) => i.received_qty === 0) &&
            <button className="btn-ghost" onClick={() => setModal('cancel')}><Ban className="h-4 w-4" />Cancel</button>}
        </>} />
      <Card className="mb-6"><Lifecycle status={s} />{s === 'REJECTED' && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700"><b>Rejected:</b> {po.rejection_reason}</p>}</Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title="Line items" bodyClass="p-0">
            <DataTable rows={po.items} columns={[
              { key: 'sku', header: 'SKU', render: (r) => <span className="font-mono text-xs">{r.sku}</span> }, { key: 'product_name', header: 'Product', className: 'max-w-[220px] truncate' },
              { key: 'quantity', header: 'Ordered', align: 'right' }, { key: 'received_qty', header: 'Received', align: 'right', render: (r) => <span className={r.received_qty === r.quantity ? 'text-emerald-600' : ''}>{r.received_qty}</span> },
              { key: 'damaged_qty', header: 'Damaged', align: 'right', render: (r) => r.damaged_qty ? <span className="text-rose-600">{r.damaged_qty}</span> : 0 },
              { key: 'invoiced_qty', header: 'Invoiced', align: 'right' }, { key: 'unit_price', header: 'Unit price', align: 'right', render: (r) => money(r.unit_price) },
              { key: 'tax_rate', header: 'GST', align: 'right', render: (r) => `${r.tax_rate}%` }, { key: 'line_total', header: 'Total', align: 'right', render: (r) => money(r.line_total) }]} />
            <div className="flex justify-end border-t border-slate-100 px-5 py-3">
              <dl className="w-60 space-y-1 text-sm"><div className="flex justify-between text-slate-500"><dt>Subtotal</dt><dd>{money(po.subtotal)}</dd></div>
                <div className="flex justify-between text-slate-500"><dt>GST</dt><dd>{money(po.tax_total)}</dd></div>
                <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{money(po.total)}</dd></div></dl>
            </div>
          </Card>
          <Card title="Goods receipts" bodyClass="p-0">
            <DataTable rows={po.receipts} emptyTitle="No goods received yet" columns={[
              { key: 'grn_number', header: 'GRN', render: (r) => <span className="font-mono text-xs">{r.grn_number}</span> }, { key: 'received_at', header: 'Received', render: (r) => dateTime(r.received_at) },
              { key: 'received_by_name', header: 'By' }, { key: 'items', header: 'Lines', render: (r) => (r.items ?? []).map((i: any) => `${i.sku}: ${i.accepted_qty}${i.damaged_qty ? ` (+${i.damaged_qty} dmg)` : ''}`).join(', ') },
              { key: 'total_value', header: 'Value', align: 'right', render: (r) => money(r.total_value) }]} />
          </Card>
          <Card title="Vendor invoices" bodyClass="p-0">
            <DataTable rows={po.invoices} emptyTitle="No vendor invoices recorded" rowHref={(r) => `/invoices/${r.id}`} columns={[
              { key: 'invoice_number', header: 'Invoice', render: (r) => <span className="font-mono text-xs">{r.invoice_number}</span> }, { key: 'vendor_invoice_no', header: 'Vendor ref' },
              { key: 'due_date', header: 'Due', render: (r) => date(r.due_date) }, { key: 'total', header: 'Total', align: 'right', render: (r) => money(r.total) },
              { key: 'amount_paid', header: 'Paid', align: 'right', render: (r) => money(r.amount_paid) }, { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} />
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Order details"><DefList items={[
            ['Vendor', <Link key="v" href={`/vendors/${po.vendor_id}`} className="text-brand-700 hover:underline">{po.vendor_name} <ArrowUpRight className="inline h-3 w-3" /></Link>],
            ['Deliver to', `${po.warehouse_code} — ${po.warehouse_name}`], ['Department', po.department_name], ['Order date', date(po.order_date)], ['Expected', date(po.expected_date)],
            ['Requested by', po.created_by_name], ['Approved by', po.approved_by_name], ['Vendor ack.', po.vendor_ack_ref && <span key="a" className="font-mono text-xs">{po.vendor_ack_ref}</span>], ['Notes', po.notes]]} /></Card>
          <Card title="Approval history">
            {po.approvals.length === 0 ? <p className="text-sm text-slate-500">Not yet submitted.</p> : (
              <ol className="relative space-y-4 border-l border-slate-200 pl-5">
                {po.approvals.map((a: any) => (
                  <li key={a.id} className="relative">
                    <span className={clsx('absolute -left-[27px] top-1 grid h-3.5 w-3.5 place-items-center rounded-full ring-4 ring-white', a.action === 'APPROVED' ? 'bg-emerald-500' : a.action === 'REJECTED' ? 'bg-rose-500' : 'bg-amber-400')} />
                    <p className="text-sm font-medium text-slate-800">{titleCase(a.action)} <span className="font-normal text-slate-500">by {a.actor_name}</span></p>
                    <p className="text-[11px] text-slate-400">{dateTime(a.created_at)} · {titleCase(a.actor_role)}</p>
                    {a.comment && <p className="mt-1 rounded-md bg-slate-50 px-2 py-1 text-xs text-slate-600">“{a.comment}”</p>}
                  </li>))}
              </ol>)}
          </Card>
          <Documents entityType="PURCHASE_ORDER" entityId={po.id} />
        </div>
      </div>

      <ConfirmDialog open={modal === 'submit'} onClose={close} title="Submit for approval?" busy={act.isPending} onConfirm={() => act.mutate({ path: 'submit' })}
        message={`${po.po_number} (${money(po.total)}) will be routed to the ${po.department_name} department manager. It can no longer be edited unless rejected.`} />
      <ConfirmDialog open={modal === 'approve'} onClose={close} title="Approve purchase order" tone="success" confirmLabel="Approve" busy={act.isPending} onConfirm={() => act.mutate({ path: 'approve', body: { comment: text || undefined } })}
        message={<>Approve <b>{po.po_number}</b> for <b>{money(po.total)}</b>. Your approval limit is <b>{money(user?.approvalLimit)}</b>.
          {!withinLimit && <span className="mt-2 block rounded-md bg-amber-50 p-2 text-amber-800">This exceeds your limit — the server will reject the approval.</span>}
          {mine && <span className="mt-2 block rounded-md bg-amber-50 p-2 text-amber-800">You created this order; segregation of duties prevents self-approval.</span>}</>}>
        <Field label="Comment (optional)"><input className="input" value={text} onChange={(e) => setText(e.target.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog open={modal === 'reject'} onClose={close} title="Reject purchase order" tone="danger" confirmLabel="Reject" busy={act.isPending} onConfirm={() => act.mutate({ path: 'reject', body: { reason: text } })}
        message="The requester will be notified and can revise and resubmit the order.">
        <Field label="Rejection reason (required)" hint="Minimum 5 characters"><textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog open={modal === 'cancel'} onClose={close} title="Cancel purchase order?" tone="danger" confirmLabel="Cancel order" busy={act.isPending} onConfirm={() => act.mutate({ path: 'cancel', body: { reason: text } })}
        message="Cancelled orders cannot receive goods or be reopened.">
        <Field label="Reason (required)"><input className="input" value={text} onChange={(e) => setText(e.target.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog open={modal === 'send'} onClose={close} title="Send to vendor" busy={act.isPending} onConfirm={() => act.mutate({ path: 'send' })}
        message={<>Transmits the order to the vendor’s API (<b>sandbox mock</b>) with a timeout, bounded retries and the PO number as idempotency key. On acknowledgement the order moves to <b>Ordered</b>.</>} />
      {modal === 'receive' && <ReceiveModal po={po} onClose={close} busy={act.isPending} onSubmit={(items, notes, key) => act.mutate({ path: 'receipts', body: { items, notes }, headers: { 'Idempotency-Key': key } })} />}
      {modal === 'invoice' && <VendorInvoiceModal po={po} onClose={close} />}
    </>
  );
}

function ReceiveModal({ po, onClose, onSubmit, busy }: { po: any; onClose: () => void; busy: boolean; onSubmit: (items: any[], notes: string, key: string) => void }) {
  const key = useMemo(() => idempotencyKey(), []); // stable per modal => safe re-submit
  const open = po.items.filter((i: any) => i.received_qty < i.quantity);
  const [rows, setRows] = useState<Record<number, { received: number; damaged: number }>>(Object.fromEntries(open.map((i: any) => [i.id, { received: i.quantity - i.received_qty, damaged: 0 }])));
  const [notes, setNotes] = useState('');
  const errors = open.map((i: any) => {
    const r = rows[i.id];
    if (r.received < 0 || r.damaged < 0) return 'Quantities cannot be negative';
    if (r.damaged > r.received) return 'Damaged cannot exceed received';
    if (r.received - r.damaged > i.quantity - i.received_qty) return `Max acceptable ${i.quantity - i.received_qty}`;
    return null;
  });
  const total = open.reduce((a: number, i: any) => a + rows[i.id].received, 0);
  return (
    <Modal open onClose={onClose} title={`Receive goods — ${po.po_number}`} size="lg" footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={busy || errors.some(Boolean) || total === 0} onClick={() => onSubmit(open.map((i: any) => ({ po_item_id: i.id, received_qty: rows[i.id].received, damaged_qty: rows[i.id].damaged })).filter((x: any) => x.received_qty > 0), notes, key)}>
        {busy && <Spinner />}Confirm receipt</button></>}>
      <p className="mb-3 text-sm text-slate-500">Accepted quantity (received − damaged) is added to stock in <b>{po.warehouse_code}</b>, posted to the stock ledger and to GRNI. Damaged units are recorded but not stocked.</p>
      <table className="min-w-full divide-y divide-slate-100 rounded-lg border border-slate-200">
        <thead className="bg-slate-50"><tr><th className="th">Product</th><th className="th text-right">Outstanding</th><th className="th w-28 text-right">Received</th><th className="th w-28 text-right">Damaged</th><th className="th text-right">Accept</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{open.map((i: any, idx: number) => (
          <tr key={i.id}>
            <td className="px-3 py-2 text-sm"><span className="font-mono text-xs">{i.sku}</span><p className="text-xs text-slate-500">{i.product_name}</p>{errors[idx] && <p className="text-xs text-rose-600">{errors[idx]}</p>}</td>
            <td className="px-3 py-2 text-right text-sm">{i.quantity - i.received_qty}</td>
            <td className="px-3 py-2"><input className="input text-right" type="number" min={0} value={rows[i.id].received} onChange={(e) => setRows({ ...rows, [i.id]: { ...rows[i.id], received: Math.floor(Number(e.target.value)) } })} aria-label="Received" /></td>
            <td className="px-3 py-2"><input className="input text-right" type="number" min={0} value={rows[i.id].damaged} onChange={(e) => setRows({ ...rows, [i.id]: { ...rows[i.id], damaged: Math.floor(Number(e.target.value)) } })} aria-label="Damaged" /></td>
            <td className="px-3 py-2 text-right text-sm font-semibold">{rows[i.id].received - rows[i.id].damaged}</td>
          </tr>))}</tbody>
      </table>
      <div className="mt-4"><Field label="Notes"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Delivery note number, carrier…" /></Field></div>
      <p className="mt-2 text-[11px] text-slate-400">Idempotency key: <span className="font-mono">{key}</span></p>
    </Modal>
  );
}

function VendorInvoiceModal({ po, onClose }: { po: any; onClose: () => void }) {
  const lines = po.items.filter((i: any) => i.received_qty > i.invoiced_qty);
  const [vno, setVno] = useState('');
  const [dt, setDt] = useState(todayIso());
  const [rows, setRows] = useState<Record<number, { quantity: number; unit_price: number }>>(Object.fromEntries(lines.map((i: any) => [i.id, { quantity: i.received_qty - i.invoiced_qty, unit_price: i.unit_price }])));
  const save = useAction(() => api.post('/invoices/purchase', { purchase_order_id: po.id, vendor_invoice_no: vno, invoice_date: dt, items: lines.map((i: any) => ({ po_item_id: i.id, ...rows[i.id] })).filter((x: any) => x.quantity > 0) }),
    { success: (r) => `Vendor invoice ${r.data.invoice_number} recorded and matched`, error: 'Invoice rejected', invalidate: ['/purchase-orders', '/invoices', '/dashboard', '/vendors'], onSuccess: onClose });
  return (
    <Modal open onClose={onClose} title={`Record vendor invoice — ${po.po_number}`} size="lg" footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={save.isPending || vno.trim().length < 2} onClick={() => save.mutate(undefined)}>{save.isPending && <Spinner />}Match & record</button></>}>
      <div className="mb-4 grid grid-cols-2 gap-4">
        <Field label="Vendor invoice number"><input className="input font-mono" value={vno} onChange={(e) => setVno(e.target.value)} placeholder="e.g. NIM-55001" /></Field>
        <Field label="Invoice date"><input className="input" type="date" value={dt} onChange={(e) => setDt(e.target.value)} /></Field>
      </div>
      <p className="mb-3 text-sm text-slate-500">Three-way match: each line’s quantity must not exceed received-but-uninvoiced quantity and its price must equal the PO price. Mismatches are rejected by the server.</p>
      <table className="min-w-full divide-y divide-slate-100 rounded-lg border border-slate-200">
        <thead className="bg-slate-50"><tr><th className="th">Product</th><th className="th text-right">PO price</th><th className="th text-right">Received</th><th className="th text-right">Invoiced</th><th className="th w-24 text-right">Qty</th><th className="th w-32 text-right">Inv. price</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{lines.map((i: any) => (
          <tr key={i.id}><td className="px-3 py-2 font-mono text-xs">{i.sku}</td><td className="px-3 py-2 text-right text-sm">{money(i.unit_price)}</td><td className="px-3 py-2 text-right text-sm">{i.received_qty}</td><td className="px-3 py-2 text-right text-sm">{i.invoiced_qty}</td>
            <td className="px-3 py-2"><input className="input text-right" type="number" min={0} value={rows[i.id].quantity} onChange={(e) => setRows({ ...rows, [i.id]: { ...rows[i.id], quantity: Math.floor(Number(e.target.value)) } })} aria-label="Invoice quantity" /></td>
            <td className="px-3 py-2"><input className="input text-right" type="number" step="0.01" value={rows[i.id].unit_price} onChange={(e) => setRows({ ...rows, [i.id]: { ...rows[i.id], unit_price: Number(e.target.value) } })} aria-label="Invoice price" /></td></tr>))}</tbody>
      </table>
    </Modal>
  );
}
