'use client';

import { useParams } from 'next/navigation';
import { TenantLayout } from '@/components/tenant/shared';
import { MetricCard } from '@/components/admin/shared';
import { useTenantAnalytics, type TenantAnalytics } from '@/hooks/useTenant';
import { PageLoading } from '@/components/ui/Skeleton';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function Fundraising({ data }: { data: NonNullable<TenantAnalytics['fundraising']> }) {
  const { totals, byWebsite, unattributed, windowDays } = data;
  const rows = byWebsite.filter((site) => site.donations > 0 || site.reversals > 0);

  return (
    <section aria-labelledby="fundraising-title" className="mb-8">
      <h2 id="fundraising-title" className="text-lg font-bold text-gray-900">Fundraising</h2>
      <p className="mb-4 text-sm text-gray-600">Activity reported by connected processors in the last {windowDays} days.</p>
      {totals.donations === 0 && totals.reversals === 0 ? (
        <p className="text-sm text-gray-600">No fundraising activity was recorded in this period.</p>
      ) : (
        <>
          <div className="mb-4 grid gap-4 md:grid-cols-3">
            <MetricCard label="Recorded donations" icon="🧾" value={totals.donations.toLocaleString()} />
            <MetricCard label="Gross raised" icon="💵" value={usd.format(totals.grossCents / 100)} />
            <MetricCard label="Refunds and reversals" icon="↩️" value={usd.format(totals.refundedCents / 100)} />
          </div>
          {totals.missingAmounts > 0 && (
            <p className="mb-4 text-sm text-gray-600">
              Connected processors omitted the amount for {totals.missingAmounts.toLocaleString()} {totals.missingAmounts === 1 ? 'event' : 'events'}. Dollar totals include the amounts reported.
            </p>
          )}
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
            <table className="w-full text-sm">
              <caption className="px-6 py-4 text-left font-semibold text-gray-900">Fundraising by website</caption>
              <thead className="bg-gray-50">
                <tr>
                  <th scope="col" className="px-6 py-3 text-left">Website</th>
                  <th scope="col" className="px-6 py-3 text-right">Donations</th>
                  <th scope="col" className="px-6 py-3 text-right">Gross raised</th>
                  <th scope="col" className="px-6 py-3 text-right">Refunds and reversals</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((site) => (
                  <tr key={site.websiteId}>
                    <th scope="row" className="px-6 py-4 text-left font-medium">{site.websiteName}</th>
                    <td className="px-6 py-4 text-right">{site.donations.toLocaleString()}</td>
                    <td className="px-6 py-4 text-right">{usd.format(site.grossCents / 100)}</td>
                    <td className="px-6 py-4 text-right">{usd.format(site.refundedCents / 100)}</td>
                  </tr>
                ))}
                {(unattributed.donations > 0 || unattributed.reversals > 0) && (
                  <tr>
                    <th scope="row" className="px-6 py-4 text-left font-medium">Unattributed to a website</th>
                    <td className="px-6 py-4 text-right">{unattributed.donations.toLocaleString()}</td>
                    <td className="px-6 py-4 text-right">{usd.format(unattributed.grossCents / 100)}</td>
                    <td className="px-6 py-4 text-right">{usd.format(unattributed.refundedCents / 100)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function Analytics({ orgId }: { orgId: string }) {
  const { data, loading, error, refetch } = useTenantAnalytics(orgId);

  if (loading) return <PageLoading />;
  if (error || !data) {
    return (
      <div role="alert" className="rounded-xl border border-gray-200 bg-white p-6">
        <p className="text-sm text-gray-700">Could not load analytics.</p>
        <button type="button" onClick={refetch} className="mt-3 text-sm font-semibold text-brand underline">
          Try again
        </button>
      </div>
    );
  }

  return (
    <>
      {data.fundraising ? <Fundraising data={data.fundraising} /> : (
        <p className="mb-8 text-sm text-gray-600">Fundraising analytics are available to organization owners and admins.</p>
      )}
      <section aria-labelledby="traffic-title" className="mb-8">
        <h2 id="traffic-title" className="mb-2 text-lg font-bold text-gray-900">Website traffic</h2>
        <p className="text-sm text-gray-600">Visitor counts and conversion rates are currently unavailable.</p>
      </section>
      <section aria-labelledby="builds-title">
        <h2 id="builds-title" className="mb-4 text-lg font-bold text-gray-900">Build jobs</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <MetricCard label="Total jobs" icon="⚙️" value={data.totalBuilds.toLocaleString()} />
          <MetricCard label="Completed jobs" icon="✅" value={data.completedBuilds.toLocaleString()} />
          <MetricCard label="Completion rate" icon="📊" value={data.totalBuilds > 0 ? `${data.successRate}%` : 'Unavailable'} />
        </div>
      </section>
    </>
  );
}

export default function AnalyticsPage() {
  const params = useParams();
  const orgId = params.id as string;

  return (
    <TenantLayout title="Analytics" subtitle="Performance across all websites" orgId={orgId}>
      <Analytics key={orgId} orgId={orgId} />
    </TenantLayout>
  );
}
