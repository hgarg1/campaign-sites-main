'use client';

/**
 * BILL-1: the billing page tells the truth until billing is connected
 * (docs/BILLING_PLAN.md): no subscription, no card, no invoices. It used to
 * draw a made-up "Pro $49" plan, a Visa card and 2024 invoices.
 */
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { TenantLayout } from '@/components/tenant/shared';
import { NoSubscriptionNotice, PlanCatalog } from '@/components/tenant/billing/PlanCatalog';

export default function BillingPage() {
  const orgId = useParams().id as string;

  return (
    <TenantLayout title="Billing" subtitle="Plans and billing" orgId={orgId}>
      <Link href={`/tenant/${orgId}/settings`} className="mb-6 inline-block text-sm font-medium text-brand hover:text-brand-700">
        ← Back to Settings
      </Link>

      <div className="space-y-8">
        <section aria-labelledby="billing-plan" className="rounded-xl border border-gray-200 bg-white p-6">
          <h2 id="billing-plan" className="mb-4 flex items-center gap-2 text-lg font-bold text-gray-900">
            <span aria-hidden="true">💳</span> Your billing
          </h2>
          <NoSubscriptionNotice orgId={orgId} />
        </section>

        <section aria-labelledby="billing-plans" className="rounded-xl border border-gray-200 bg-white p-6">
          <h2 id="billing-plans" className="mb-4 flex items-center gap-2 text-lg font-bold text-gray-900">
            <span aria-hidden="true">🧭</span> Plans
          </h2>
          <PlanCatalog />
        </section>

        <section aria-labelledby="billing-invoices" className="rounded-xl border border-gray-200 bg-white p-6">
          <h2 id="billing-invoices" className="mb-2 flex items-center gap-2 text-lg font-bold text-gray-900">
            <span aria-hidden="true">🧾</span> Invoices
          </h2>
          <p className="text-sm text-gray-600">
            Invoices for a plan arranged with our team are sent to you directly. Once online billing is connected,
            they&apos;ll be listed here.
          </p>
        </section>
      </div>
    </TenantLayout>
  );
}
