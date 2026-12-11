import Link from 'next/link';

/**
 * BILL-13: the Settings page's Billing tab points to the billing page, where the plan, usage,
 * plans on offer and invoices are (it used to repeat a "not connected yet" notice).
 */
export function BillingLinkCard({ orgId }: { orgId: string }) {
  return (
    <div className="rounded-lg border border-brand-200 bg-brand-50 p-4">
      <p className="flex items-center gap-2 font-semibold text-brand-900">
        <span aria-hidden="true">💳</span>
        Plans and billing
      </p>
      <p className="mt-1 text-sm text-brand-800">Your plan, what it allows and what you’ve used, the plans on offer, and your invoices.</p>
      <div className="mt-3 flex flex-wrap gap-3 text-sm font-medium">
        <Link href={`/tenant/${orgId}/settings/billing`} className="rounded-lg bg-brand px-3 py-1.5 text-white hover:bg-brand-700">
          Open billing →
        </Link>
        <Link href={`/tenant/${orgId}/usage`} className="rounded-lg border border-brand-300 bg-white px-3 py-1.5 text-brand-700 hover:bg-brand-50">
          <span aria-hidden="true">💾</span> See this month’s usage
        </Link>
      </div>
    </div>
  );
}
