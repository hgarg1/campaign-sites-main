'use client';

/**
 * No billing system is connected: there are no subscriptions, invoices or
 * payments to show, so this says so rather than drawing an "active"
 * subscription and a $0 balance. Measured model spend is on the Costs tab.
 */
export function BillingOverview() {
  return (
    <div className="bg-white rounded-lg border border-gray-200 p-6">
      <h3 className="text-lg font-semibold text-gray-900">Billing</h3>
      <p className="text-sm text-gray-600 mt-2">
        No billing system is connected, so there are no subscriptions, invoices or payments to show.
      </p>
      <p className="text-sm text-gray-600 mt-2">
        What the platform spends on model calls is measured: see the Costs tab.
      </p>
    </div>
  );
}
