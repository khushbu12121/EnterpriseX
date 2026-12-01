'use client';

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { CheckCircle2, Truck, FileText, Ban, PlayCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useAction, useOne } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { money, date, dateTime } from '@/lib/format';
import { Card, ConfirmDialog, DefList, ErrorState, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui';
import { DataTable } from '@/components/table';

export default function SalesOrderDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can, user } = useAuth();
  const { data: so, isLoading, error, refetch } = useOne(`/sales-orders/${id}`);
  const [modal, setModal] = useState<null | 'confirm' | 'fulfil' | 'cancel' | 'invoice' | 'process'>(null);
  const inv = ['/sales-orders', '/inventory', '/dashboard', '/invoices', '/products'];
  const act = useAction((path: string) => api.post(`/sales-orders/${id}/${path}`), { success: (r) => `${r.data.so_number} is now ${r.data.status.toLowerCase()}`, error: 'Action rejected', invalidate: inv, onSuccess: () => setModal(null) });
  const invoice = useAction(() => api.post('/invoices/sales', { sales_order_id: Number(id) }), { success: (r) => `Invoice ${r.data.invoice_number} issued`, error: 'Could not generate invoice', invalidate: inv, onSuccess: (r) => router.push(`/invoices/${r.data.id}`) });
  if (error) return <ErrorState error={error} retry={refetch} />;
  if (isLoading || !so) return <div className="card"><LoadingBlock /></div>;
  const s = so.status;
  return (
    <>
      <PageHeader title={so.so_number} subtitle={<span className="flex items-center gap-2"><StatusBadge status={s} />{so.customer_name} · {money(so.total)}</span>} actions={<>
        {s === 'DRAFT' && can('so:create') && <button className="btn-primary" onClick={() => setModal('confirm')}><CheckCircle2 className="h-4 w-4" />Confirm & reserve stock</button>}
        {s === 'CONFIRMED' && can('so:fulfil') && (!user?.warehouseId || user.warehouseId === so.warehouse_id) && <button className="btn-secondary" onClick={() => setModal('process')}><PlayCircle className="h-4 w-4" />Start picking</button>}
        {['CONFIRMED', 'PROCESSING'].includes(s) && can('so:fulfil') && (!user?.warehouseId || user.warehouseId === so.warehouse_id) && <button className="btn-primary" onClick={() => setModal('fulfil')}><Truck className="h-4 w-4" />Fulfil & ship</button>}
        {s === 'FULFILLED' && can('invoice:create_sales') && <button className="btn-primary" onClick={() => setModal('invoice')}><FileText className="h-4 w-4" />Generate invoice</button>}
        {['DRAFT', 'CONFIRMED', 'PROCESSING'].includes(s) && can('so:create') && <button className="btn-ghost" onClick={() => setModal('cancel')}><Ban className="h-4 w-4" />Cancel</button>}
      </>} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title="Order lines" bodyClass="p-0">
            <DataTable rows={so.items} columns={[
              { key: 'sku', header: 'SKU', render: (r) => <span className="font-mono text-xs">{r.sku}</span> }, { key: 'product_name', header: 'Product', className: 'max-w-[220px] truncate' },
              { key: 'quantity', header: 'Qty', align: 'right' }, { key: 'fulfilled_qty', header: 'Shipped', align: 'right' },
              ...(['DRAFT', 'CONFIRMED', 'PROCESSING'].includes(s) ? [{ key: 'on_hand', header: 'On hand / reserved', align: 'right' as const, render: (r: any) => <span className="text-xs text-slate-500">{r.on_hand} / {r.reserved}</span> }] : []),
              { key: 'unit_price', header: 'Price', align: 'right', render: (r) => money(r.unit_price) }, { key: 'tax_rate', header: 'GST', align: 'right', render: (r) => `${r.tax_rate}%` },
              { key: 'line_total', header: 'Total', align: 'right', render: (r) => money(r.line_total) }]} />
            <div className="flex justify-end border-t border-slate-100 px-5 py-3"><dl className="w-60 space-y-1 text-sm">
              <div className="flex justify-between text-slate-500"><dt>Subtotal</dt><dd>{money(so.subtotal)}</dd></div><div className="flex justify-between text-slate-500"><dt>GST</dt><dd>{money(so.tax_total)}</dd></div>
              <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{money(so.total)}</dd></div></dl></div>
          </Card>
          <Card title="Shipments (stock ledger)" bodyClass="p-0">
            <DataTable rows={so.movements} emptyTitle="Not shipped yet" columns={[{ key: 'created_at', header: 'Date', render: (r) => dateTime(r.created_at) }, { key: 'sku', header: 'SKU' },
              { key: 'movement_type', header: 'Movement', render: (r) => <StatusBadge status={r.movement_type} /> }, { key: 'qty_out', header: 'Qty out', align: 'right' }]} />
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Order details"><DefList items={[['Customer', `${so.customer_code} — ${so.customer_name}`], ['Email', so.customer_email], ['Ships from', so.warehouse_code], ['Order date', date(so.order_date)],
            ['Confirmed', dateTime(so.confirmed_at)], ['Fulfilled', dateTime(so.fulfilled_at)], ['Sales rep', so.created_by_name], ['Notes', so.notes]]} /></Card>
          <Card title="Invoices" bodyClass="p-0"><DataTable rows={so.invoices} emptyTitle="Not invoiced" rowHref={(r) => `/invoices/${r.id}`} columns={[
            { key: 'invoice_number', header: 'Invoice', render: (r) => <span className="font-mono text-xs">{r.invoice_number}</span> }, { key: 'total', header: 'Total', align: 'right', render: (r) => money(r.total) },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }]} /></Card>
        </div>
      </div>
      <ConfirmDialog open={modal === 'confirm'} onClose={() => setModal(null)} title="Confirm order?" busy={act.isPending} onConfirm={() => act.mutate('confirm')} message="Stock availability is re-checked and the quantities are reserved so they cannot be sold twice." />
      <ConfirmDialog open={modal === 'process'} onClose={() => setModal(null)} title="Start picking?" busy={act.isPending} onConfirm={() => act.mutate('process')} message="Marks the order as Processing in the warehouse." />
      <ConfirmDialog open={modal === 'fulfil'} onClose={() => setModal(null)} title="Fulfil and ship?" tone="success" confirmLabel="Ship order" busy={act.isPending} onConfirm={() => act.mutate('fulfil')}
        message="Deducts reserved stock, writes SALES_SHIPMENT movements to the stock ledger and posts the COGS journal. This happens exactly once." />
      <ConfirmDialog open={modal === 'cancel'} onClose={() => setModal(null)} title="Cancel order?" tone="danger" confirmLabel="Cancel order" busy={act.isPending} onConfirm={() => act.mutate('cancel')} message="Any reserved stock is released." />
      <ConfirmDialog open={modal === 'invoice'} onClose={() => setModal(null)} title="Generate sales invoice?" busy={invoice.isPending} onConfirm={() => invoice.mutate(undefined)}
        message="Issues the invoice (due date from customer payment terms), posts AR / Revenue / Output GST, and emails the customer (simulated). Only one invoice per order is allowed." />
    </>
  );
}
