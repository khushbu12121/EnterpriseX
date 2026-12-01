'use client';

import { useParams } from 'next/navigation';
import { useOne } from '@/lib/hooks';
import { ErrorState, LoadingBlock, PageHeader } from '@/components/ui';
import { PurchaseOrderForm } from '@/components/po-form';

export default function EditPurchaseOrder() {
  const { id } = useParams<{ id: string }>();
  const { data, error, isLoading } = useOne(`/purchase-orders/${id}`);
  if (error) return <ErrorState error={error} />;
  if (isLoading || !data) return <div className="card"><LoadingBlock /></div>;
  return (<><PageHeader title={`Edit ${data.po_number}`} subtitle={data.status === 'REJECTED' ? `Rejected: ${data.rejection_reason} — saving returns it to Draft.` : 'Only draft orders can be edited.'} /><PurchaseOrderForm initial={data} /></>);
}
