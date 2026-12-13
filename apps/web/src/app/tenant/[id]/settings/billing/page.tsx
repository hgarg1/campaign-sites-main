'use client';

/**
 * Settings → Billing (BILL-13, docs/BILLING_PLAN.md): the plan, what it allows and what has been
 * used, the plans on offer and the invoices. Stripe's return and the billing notices link here.
 */
import { useParams } from 'next/navigation';
import { BillingView } from '@/components/tenant/billing/BillingView';

export default function BillingPage() {
  const orgId = useParams().id as string;
  return <BillingView orgId={orgId} />;
}
