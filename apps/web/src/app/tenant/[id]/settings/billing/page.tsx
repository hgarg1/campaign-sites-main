'use client';

/**
 * BILL-13: plans and billing (docs/BILLING_PLAN.md). BillingView renders inside TenantLayout,
 * which provides the toasts it reports through.
 */
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { TenantLayout } from '@/components/tenant/shared';
import { BillingView } from '@/components/tenant/billing/BillingView';

export default function BillingPage() {
  const orgId = useParams().id as string;

  return (
    <TenantLayout title="Billing" subtitle="Plans and billing" orgId={orgId}>
      <Link href={`/tenant/${orgId}/settings`} className="mb-6 inline-block text-sm font-medium text-brand hover:text-brand-700">
        ← Back to Settings
      </Link>
      <BillingView orgId={orgId} />
    </TenantLayout>
  );
}
