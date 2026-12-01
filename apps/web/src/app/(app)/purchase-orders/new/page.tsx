'use client';

import { PageHeader, Forbidden } from '@/components/ui';
import { PurchaseOrderForm } from '@/components/po-form';
import { useAuth } from '@/lib/auth';

export default function NewPurchaseOrder() {
  const { can } = useAuth();
  if (!can('po:create')) return <Forbidden />;
  return (<><PageHeader title="New purchase order" subtitle="Prices default from the product catalogue. Totals and tax are recalculated by the server." /><PurchaseOrderForm /></>);
}
