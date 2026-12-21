'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { TenantLayout } from '@/components/tenant/shared';
import { useTenantAnalytics, type TenantAnalytics } from '@/hooks/useTenant';
import { PageLoading } from '@/components/ui/Skeleton';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const formatCents = (cents: number) => usd.format(cents / 100);

function Fundraising({ data, orgId }: { orgId: string; data: NonNullable<TenantAnalytics['fundraising']> }) {
  const { totals, byWebsite, unattributed, windowDays } = data;
  const rows = byWebsite.filter((site) => site.donations > 0 || site.reversals > 0);
  if (unattributed.donations > 0 || unattributed.reversals > 0) {
    rows.push({ ...unattributed, websiteId: '', websiteName: 'Unattributed to a website' });
  }

  return (
    <section aria-labelledby="fundraising-title" className="space-y-4">
      <header>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 id="fundraising-title" className="text-xl font-semibold tracking-tight text-gray-900">Fundraising</h2>
          <p className="rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700">
            Last {windowDays} days
          </p>
        </div>
        <p className="mt-1 text-sm text-gray-600">Activity reported by connected processors.</p>
      </header>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-600">
          No fundraising activity was recorded in this period.
        </p>
      ) : (
        <>
          <div className="grid overflow-hidden rounded-2xl bg-[radial-gradient(ellipse_at_top_left,#263e55_0%,#14243a_50%,#101a2b_100%)] text-white shadow-raised lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <dl className="px-5 py-5 sm:px-7 sm:py-6">
              <dt className="text-sm font-medium text-slate-200">Gross raised</dt>
              <dd className="mt-2 text-[clamp(1.875rem,7vw,3.25rem)] font-bold leading-none tracking-tight text-emerald-200 tabular-nums [overflow-wrap:anywhere]">
                {formatCents(totals.grossCents)}
              </dd>
            </dl>
            <div className="grid grid-cols-2 divide-x divide-white/15 border-t border-white/15 lg:border-l lg:border-t-0">
              <dl className="flex min-w-0 flex-col justify-center gap-1.5 px-5 py-3 sm:px-7 sm:py-4">
                <dt className="text-xs text-slate-200 sm:text-sm">Recorded donations</dt>
                <dd className="text-xl font-semibold leading-tight tabular-nums sm:text-2xl [overflow-wrap:anywhere]">
                  {totals.donations.toLocaleString()}
                </dd>
              </dl>
              <dl className="flex min-w-0 flex-col justify-center gap-1.5 px-5 py-3 sm:px-7 sm:py-4">
                <dt className="text-xs text-slate-200 sm:text-sm">Refunds and reversals</dt>
                <dd className="text-xl font-semibold leading-tight tabular-nums sm:text-2xl [overflow-wrap:anywhere]">
                  {formatCents(totals.refundedCents)}
                </dd>
              </dl>
            </div>
          </div>

          {totals.missingAmounts > 0 && (
            <p className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-gray-600">
              Dollar totals exclude {totals.missingAmounts.toLocaleString()} {totals.missingAmounts === 1 ? 'event' : 'events'} without a reported amount.
            </p>
          )}

          <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-gray-100 px-4 py-3.5 sm:px-5">
              <h3 id="fundraising-websites-title" className="text-sm font-semibold text-gray-900">Fundraising by website</h3>
              <Link href={`/tenant/${orgId}/contributions`} className="text-xs font-medium text-blue-700 underline underline-offset-2">
                View contributions
              </Link>
            </div>
            <table role="table" aria-labelledby="fundraising-websites-title" className="block w-full text-sm lg:table">
              <thead role="rowgroup" className="sr-only bg-gray-50 text-xs text-gray-600 lg:not-sr-only lg:table-header-group">
                <tr role="row">
                  <th role="columnheader" scope="col" className="px-5 py-2.5 text-left font-medium">Website</th>
                  <th role="columnheader" scope="col" className="px-5 py-2.5 text-right font-medium">Donations</th>
                  <th role="columnheader" scope="col" className="px-5 py-2.5 text-right font-medium">Gross raised</th>
                  <th role="columnheader" scope="col" className="px-5 py-2.5 text-right font-medium">Refunds and reversals</th>
                </tr>
              </thead>
              <tbody role="rowgroup" className="block divide-y divide-gray-100 lg:table-row-group">
                {rows.map((site) => (
                  <tr key={site.websiteId} role="row" className="grid grid-cols-3 gap-x-2 gap-y-2 px-4 py-3 sm:px-5 lg:table-row">
                    <th role="rowheader" scope="row" className="col-span-3 text-left font-medium text-gray-900 [overflow-wrap:anywhere] lg:px-5 lg:py-3.5">
                      {site.websiteName}
                    </th>
                    <td role="cell" className="min-w-0 text-gray-900 [overflow-wrap:anywhere] lg:px-5 lg:py-3.5 lg:text-right">
                      {site.donations.toLocaleString()}
                      <span aria-hidden="true" className="block text-xs leading-tight text-gray-600 lg:hidden">Donations</span>
                    </td>
                    <td role="cell" className="min-w-0 font-medium text-gray-900 [overflow-wrap:anywhere] lg:px-5 lg:py-3.5 lg:text-right">
                      {formatCents(site.grossCents)}
                      <span aria-hidden="true" className="block text-xs font-normal leading-tight text-gray-600 lg:hidden">Gross raised</span>
                    </td>
                    <td role="cell" className="min-w-0 text-gray-900 [overflow-wrap:anywhere] lg:px-5 lg:py-3.5 lg:text-right">
                      {formatCents(site.refundedCents)}
                      <span aria-hidden="true" className="block text-xs leading-tight text-gray-600 lg:hidden">Refunds & reversals</span>
                    </td>
                  </tr>
                ))}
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
      <div role="alert" className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6">
        <p className="text-sm text-gray-700">Could not load analytics.</p>
        <button type="button" onClick={refetch} className="mt-3 text-sm font-semibold text-brand underline">
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {data.fundraising ? <Fundraising data={data.fundraising} orgId={orgId} /> : (
        <p className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-600">
          Fundraising analytics are available to organization owners and admins.
        </p>
      )}
      <section aria-labelledby="builds-title" className="rounded-2xl border border-gray-200 bg-white px-4 py-3.5 sm:px-5">
        <h2 id="builds-title" className="text-sm font-semibold text-gray-900">Build jobs</h2>
        <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-gray-100 pt-3">
          <div>
            <dt className="text-xs text-gray-600">Total jobs</dt>
            <dd className="mt-1 text-base font-semibold text-gray-900 tabular-nums">{data.totalBuilds.toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-xs text-gray-600">Completed jobs</dt>
            <dd className="mt-1 text-base font-semibold text-gray-900 tabular-nums">{data.completedBuilds.toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-xs text-gray-600">Completion rate</dt>
            <dd className="mt-1 text-base font-semibold text-gray-900 tabular-nums">
              {data.totalBuilds > 0 ? `${data.successRate}%` : 'Unavailable'}
            </dd>
          </div>
        </dl>
      </section>
      <p className="text-xs text-gray-600">Website traffic and conversion data are unavailable.</p>
    </div>
  );
}

export default function AnalyticsPage() {
  const params = useParams();
  const orgId = params.id as string;

  return (
    <TenantLayout title="Analytics" subtitle="Fundraising and build activity" orgId={orgId}>
      <Analytics key={orgId} orgId={orgId} />
    </TenantLayout>
  );
}
