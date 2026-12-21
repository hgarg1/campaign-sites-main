'use client';

/**
 * PW-408: what the organization used this month, counted live, and in past
 * months, from the monthly rollups. BILL-5: the plan and how much of each
 * limit is used, above them.
 */
import { useParams } from 'next/navigation';
import { TenantLayout } from '@/components/tenant/shared';
import { useTenantUsage } from '@/hooks/useTenant';
import { PageLoading } from '@/components/ui/Skeleton';
import { formatBytes, formatUsd, monthLabel } from '@/lib/usage-format';
import { PlanMeters } from '@/components/tenant/billing/PlanMeters';

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <p className="text-sm font-medium text-gray-600">{label}</p>
      <p className="mt-1 text-2xl font-bold text-gray-900">{value}</p>
      {detail && <p className="mt-1 text-xs text-gray-500">{detail}</p>}
    </div>
  );
}

export default function UsagePage() {
  const orgId = useParams().id as string;
  const { data, loading, error } = useTenantUsage(orgId);

  return (
    <TenantLayout title="Usage" subtitle="What your organization has used, by calendar month (UTC)" orgId={orgId}>
      {loading ? (
        <PageLoading />
      ) : error || !data ? (
        <div className="rounded-xl border border-gray-200 bg-white p-12 text-center text-gray-500">Usage could not be loaded. Try again in a minute.</div>
      ) : (
        <div className="space-y-6">
          {data.limits && <PlanMeters usage={data.limits} billingHref={`/tenant/${orgId}/settings/billing`} />}
          <section aria-labelledby="usage-current">
            <h2 id="usage-current" className="mb-3 text-lg font-semibold text-gray-900">
              {monthLabel(data.current.month)} so far
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Site builds" value={data.current.runs.toLocaleString()} detail={`${data.current.buildStages.toLocaleString()} build steps`} />
              <Stat label="Editor AI requests" value={data.current.editorActions.toLocaleString()} />
              <Stat label="AI cost" value={formatUsd(data.current.llmCostUsd)} detail={`${data.current.llmCalls.toLocaleString()} model calls`} />
              <Stat label="Media stored" value={formatBytes(data.current.storageBytes)} detail="Uploaded images and files" />
            </div>
            <p className="mt-3 text-xs text-gray-500">Bandwidth is not measured yet.</p>
          </section>

          <section aria-labelledby="usage-history" className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
            <h2 id="usage-history" className="px-4 pt-4 text-lg font-semibold text-gray-900">
              Past months
            </h2>
            {data.history.length === 0 ? (
              <p className="p-4 text-sm text-gray-600">Nothing yet: this is your organization&apos;s first month.</p>
            ) : (
              <table className="mt-2 min-w-full max-sm:min-w-[36rem] text-sm">
                <thead className="bg-gray-50 text-left text-xs font-medium uppercase tracking-wide text-gray-500">
                  <tr>
                    <th scope="col" className="px-4 py-3">Month</th>
                    <th scope="col" className="px-4 py-3 text-right">Site builds</th>
                    <th scope="col" className="px-4 py-3 text-right">Editor AI requests</th>
                    <th scope="col" className="px-4 py-3 text-right">AI cost</th>
                    <th scope="col" className="px-4 py-3 text-right">Media stored</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {data.history.map((m) => (
                    <tr key={m.month}>
                      <th scope="row" className="px-4 py-3 text-left font-medium text-gray-900">{monthLabel(m.month)}</th>
                      <td className="px-4 py-3 text-right font-mono text-gray-700">{m.runs.toLocaleString()}</td>
                      <td className="px-4 py-3 text-right font-mono text-gray-700">{m.editorActions.toLocaleString()}</td>
                      <td className="px-4 py-3 text-right font-mono text-gray-700">{formatUsd(m.llmCostUsd)}</td>
                      <td className="px-4 py-3 text-right font-mono text-gray-700">{formatBytes(m.storageBytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </TenantLayout>
  );
}
