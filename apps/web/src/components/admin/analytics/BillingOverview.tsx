'use client';

import Link from 'next/link';

/**
 * BILL-6: the plan catalogue is on Billing & Plans; each organization's billing is on its page.
 * Online payment (Stripe) is not connected yet, so there is no revenue to chart
 * here. Measured model spend is on the Costs tab.
 */
export function BillingOverview() {
  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
      <h3 className="text-lg font-semibold text-gray-900">
        <span aria-hidden="true">💳</span> Billing
      </h3>
      <p className="text-sm text-gray-600 mt-2">
        Online payment is not connected yet, so there are no subscriptions, invoices or payments to show. The plan catalogue is on{' '}
        <Link href="/admin/portal/billing" className="font-medium text-blue-700 hover:text-blue-800">
          Billing &amp; Plans
        </Link>
        ; each organization&apos;s plan and arrangement are on its page, under <span aria-hidden="true">💳</span> Billing.
      </p>
      <p className="text-sm text-gray-600 mt-2">
        What the platform spends on model calls is measured: see the Costs tab.
      </p>
    </div>
  );
}
