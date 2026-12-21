'use client';

/**
 * What this page used to offer with invented values (API keys, webhooks,
 * global rate limits, retention and backups, feature flags). None of them
 * exists in the platform, so they are listed as unavailable rather than shown
 * as forms that save nothing.
 */
export function NotConfigurableHere() {
  return (
    <div className="bg-gray-50 rounded-xl border border-gray-200 p-4 sm:p-6">
      <h3 className="text-sm font-semibold text-gray-900">Not available here</h3>
      <ul className="mt-2 text-sm text-gray-600 list-disc pl-5 space-y-1">
        <li>Platform API keys and outgoing webhooks: the platform issues none. (Each integration&apos;s contribution webhook is issued on its site.)</li>
        <li>Global API rate limits: there are none. Besides the attempt limits above, each site&apos;s public forms limit submissions per visitor and per site.</li>
        <li>Data retention and backups: not managed by this application.</li>
        <li>Feature flags: the platform has none.</li>
      </ul>
    </div>
  );
}
