'use client';

/**
 * BILL-17 (docs/BILLING_PLAN.md): the admin billing overview. Subscriptions by plan and status,
 * MRR, what needs attention (past due, ended, ending within 30 days, refunds and disputes) and
 * each payer's organizations with this month's use. Each organization links to its 💳 Billing tab.
 */
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { liveJson, useLiveRefresh } from '@/lib/live';
import { PageLoading } from '@/components/ui/Skeleton';
import type { BillingOverview as Overview, OverviewOrg, PayerUsage } from '@/lib/billing/overview';
import { topics } from '@/lib/live-topics';

const STATUS: Record<string, { label: string; emoji: string }> = {
  ACTIVE: { label: 'Paying', emoji: '✅' },
  TRIALING: { label: 'Trial', emoji: '🧪' },
  PAST_DUE: { label: 'Past due', emoji: '⏰' },
  UNPAID: { label: 'Unpaid', emoji: '⛔' },
  INCOMPLETE: { label: 'First payment pending', emoji: '⏳' },
  CANCELED: { label: 'Cancelled', emoji: '🚫' },
  COMPED: { label: 'Arranged', emoji: '🤝' },
  NONE: { label: 'No plan', emoji: '➖' },
};
const COMP_REASON: Record<string, string> = {
  SALES_CONTRACT: 'sales contract',
  SERVICE_CREDIT: 'service credit',
  INTERNAL_TEST: 'internal test',
};

const money = (usd: number) => usd.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: usd % 1 ? 2 : 0 });
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '—');
const billingTab = (orgId: string) => `/admin/portal/organizations/${orgId}?tab=billing`;

function Stat({ emoji, label, value, hint }: { emoji: string; label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-sm font-medium text-gray-700">
        <span aria-hidden="true">{emoji}</span> {label}
      </p>
      <p className="mt-1 text-2xl font-semibold text-gray-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-gray-600">{hint}</p>}
    </div>
  );
}

function Panel({ emoji, title, children, id }: { emoji: string; title: string; children: ReactNode; id: string }) {
  return (
    <section aria-labelledby={id} className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
      <h3 id={id} className="mb-3 flex items-center gap-2 text-base font-semibold text-gray-900">
        <span aria-hidden="true">{emoji}</span> {title}
      </h3>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-gray-600">{children}</p>;

function OrgList({ orgs, count, dateLabel, label }: { orgs: OverviewOrg[]; count: number; dateLabel: string; label: string }) {
  if (!count) return <Empty>None.</Empty>;
  return (
    <>
      <ul className="divide-y divide-gray-100" aria-label={label}>
        {orgs.map((o) => (
          <li key={o.orgId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm">
            <Link href={billingTab(o.orgId)} className="font-medium text-blue-700 hover:text-blue-900">
              {o.name}
            </Link>
            <span className="text-gray-700">
              {o.planName} · <span aria-hidden="true">{STATUS[o.status]?.emoji}</span> {STATUS[o.status]?.label ?? o.status}
              {o.date && ` · ${dateLabel} ${day(o.date)}`}
            </span>
          </li>
        ))}
      </ul>
      {count > orgs.length && (
        <p className="mt-2 text-xs text-gray-600">
          Showing {orgs.length} of {count.toLocaleString()}.
        </p>
      )}
    </>
  );
}

function PayerRow({ payer }: { payer: Overview['payers'][number] }) {
  const [open, setOpen] = useState(false);
  const [usage, setUsage] = useState<PayerUsage | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch(`/api/admin/billing/payers/${payer.orgId}`, { cache: 'no-store' });
      if (!res.ok) throw new Error();
      setUsage(await res.json());
    } catch {
      setFailed(true);
    }
  }, [payer.orgId]);

  const toggle = () => {
    setOpen((o) => !o);
    if (!usage) load();
  };

  const cap = (used: number, limit: number | null, fmt: (n: number) => string) => `${fmt(used)} of ${limit === null ? 'unlimited' : fmt(limit)}`;
  return (
    <li className="py-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Link href={billingTab(payer.orgId)} className="font-medium text-blue-700 hover:text-blue-900">
          {payer.name}
        </Link>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={`payer-${payer.orgId}`}
          className="rounded-lg border border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50"
        >
          <span aria-hidden="true">🏛️</span> Pays for {payer.members.toLocaleString()} · {open ? 'Hide' : 'Show'} this month’s use
        </button>
      </div>
      {open && (
        <div id={`payer-${payer.orgId}`} className="mt-2 rounded-lg bg-gray-50 p-3">
          {failed ? (
            <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-800">
              <span aria-hidden="true">⚠️</span> Couldn’t load its use.
              <button type="button" onClick={load} className="font-medium underline">
                Try again
              </button>
            </p>
          ) : !usage ? (
            <p className="text-sm text-gray-600">Loading…</p>
          ) : (
            <>
              <p className="text-sm text-gray-800">
                {usage.payer.planName} plan, shared: <span aria-hidden="true">🏗️</span> {cap(usage.pool.runs, usage.pool.buildsPerMonth, (n) => n.toLocaleString())} builds ·{' '}
                <span aria-hidden="true">🤖</span> {cap(usage.pool.spentUsd, usage.pool.llmBudgetUsdPerMonth, (n) => money(n))} AI budget
              </p>
              {usage.members.length ? (
                <table className="mt-2 w-full text-left text-sm">
                  <caption className="sr-only">This month’s use by each organization {usage.payer.name} pays for</caption>
                  <thead>
                    <tr className="text-xs text-gray-600">
                      <th scope="col" className="py-1 font-medium">Organization</th>
                      <th scope="col" className="py-1 text-right font-medium">Builds</th>
                      <th scope="col" className="py-1 text-right font-medium">AI spend</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.members.map((m) => (
                      <tr key={m.orgId} className="border-t border-gray-200">
                        <td className="py-1">
                          <Link href={billingTab(m.orgId)} className="text-blue-700 hover:text-blue-900">
                            {m.name}
                          </Link>
                        </td>
                        <td className="py-1 text-right tabular-nums text-gray-900">{m.runs.toLocaleString()}</td>
                        <td className="py-1 text-right tabular-nums text-gray-900">{money(m.spentUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <Empty>It pays for no organization now.</Empty>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

export function BillingOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setError(false);
    try {
      const res = await fetch('/api/admin/billing/overview', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      setData(await res.json());
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  // LIVE-13: payments, comps and overrides made elsewhere (the webhook, another admin) show here.
  useLiveRefresh(
    async (signal) => {
      setData(await liveJson<Overview>(await fetch('/api/admin/billing/overview', { cache: 'no-store', signal })));
      setError(false);
    },
    { enabled: data !== null || error, cadence: 'slow', topics: [topics.admin.billing] },
  );

  if (error && !data) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <span>
          <span aria-hidden="true">⚠️</span> Couldn’t load the billing overview.
        </span>
        <button type="button" onClick={load} className="rounded-lg border border-red-300 bg-white px-3 py-1 font-medium text-red-800 hover:bg-red-100">
          Try again
        </button>
      </div>
    );
  }
  if (!data) return <PageLoading />;

  const statuses = Object.keys(STATUS).filter((s) => data.plans.some((p) => p.statuses[s as keyof typeof p.statuses]));
  return (
    <div className="space-y-4">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900">
        <span aria-hidden="true">📊</span> Overview
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat emoji="💵" label="Monthly recurring revenue" value={money(data.mrrUsd)} hint={`${data.paying.toLocaleString()} paying${data.trialing ? `, ${data.trialing} in a trial` : ''}. Yearly prices count a twelfth. Before tax.`} />
        <Stat emoji="⏰" label="Past due or in grace" value={data.pastDue.count.toLocaleString()} hint="Full service until the grace ends." />
        <Stat emoji="⛔" label="No paid or arranged plan" value={data.ended.count.toLocaleString()} hint="Their grace is over; sites stay live." />
        <Stat emoji="📅" label={`Ending within 30 days`} value={data.endingCount.toLocaleString()} hint="Arranged plans and overrides." />
      </div>

      <Panel emoji="📦" title="Organizations by plan" id="billing-by-plan">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <caption className="sr-only">Organizations paying for themselves, by plan and status</caption>
            <thead>
              <tr className="text-xs text-gray-600">
                <th scope="col" className="py-1.5 font-medium">Plan</th>
                {statuses.map((s) => (
                  <th key={s} scope="col" className="py-1.5 text-right font-medium">
                    <span aria-hidden="true">{STATUS[s].emoji}</span> {STATUS[s].label}
                  </th>
                ))}
                <th scope="col" className="py-1.5 text-right font-medium">All</th>
              </tr>
            </thead>
            <tbody>
              {data.plans.map((p) => (
                <tr key={p.key} className="border-t border-gray-100">
                  <th scope="row" className="py-1.5 font-medium text-gray-900">
                    {p.key === 'free' ? (
                      <>
                        <span aria-hidden="true">🆓</span> Free (drafts)
                      </>
                    ) : (
                      p.name
                    )}
                  </th>
                  {p.key === 'free' && statuses.length > 0 ? (
                    <td colSpan={statuses.length} className="py-1.5 text-right text-xs text-gray-600">
                      Nothing owed
                    </td>
                  ) : (
                    statuses.map((s) => (
                      <td key={s} className="py-1.5 text-right tabular-nums text-gray-900">
                        {(p.statuses[s as keyof typeof p.statuses] ?? 0).toLocaleString()}
                      </td>
                    ))
                  )}
                  <td className="py-1.5 text-right font-semibold tabular-nums text-gray-900">{p.total.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-gray-600">
          <span aria-hidden="true">🏛️</span> Plus {data.billedThrough.toLocaleString()} billed through an organization above them, and{' '}
          {data.noAccount.count.toLocaleString()} more on {data.noAccount.planName} with no account yet.
        </p>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel emoji="⏰" title="Past due or in grace" id="billing-past-due">
          <OrgList orgs={data.pastDue.orgs} count={data.pastDue.count} dateLabel="grace ends" label="Past due or in grace" />
        </Panel>
        <Panel emoji="⛔" title="No paid or arranged plan" id="billing-ended">
          <OrgList orgs={data.ended.orgs} count={data.ended.count} dateLabel="ended" label="No paid or arranged plan" />
        </Panel>
        <Panel emoji="📅" title="Ending within 30 days" id="billing-ending">
          {data.compsEnding.length + data.overridesEnding.length === 0 ? (
            <Empty>Nothing ends in the next 30 days.</Empty>
          ) : (
            <ul className="divide-y divide-gray-100" aria-label="Arranged plans and overrides ending within 30 days">
              {data.compsEnding.map((c) => (
                <li key={`c-${c.orgId}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm">
                  <Link href={billingTab(c.orgId)} className="font-medium text-blue-700 hover:text-blue-900">
                    {c.name}
                  </Link>
                  <span className="text-gray-700">
                    <span aria-hidden="true">🤝</span> {c.planName}
                    {c.compReason ? ` (${COMP_REASON[c.compReason] ?? c.compReason})` : ''} ends {day(c.compedUntil)}
                  </span>
                </li>
              ))}
              {data.overridesEnding.map((o) => (
                <li key={`o-${o.id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm">
                  <Link href={billingTab(o.orgId)} className="font-medium text-blue-700 hover:text-blue-900">
                    {o.name}
                  </Link>
                  <span className="text-gray-700">
                    <span aria-hidden="true">🎚️</span> Override ends {day(o.expiresAt)}: {o.reason}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {data.endingCount > data.compsEnding.length + data.overridesEnding.length && (
            <p className="mt-2 text-xs text-gray-600">
              Showing the {data.compsEnding.length + data.overridesEnding.length} ending soonest, of {data.endingCount.toLocaleString()}.
            </p>
          )}
        </Panel>
        <Panel emoji="↩️" title="Refunds and disputes, last 90 days" id="billing-money">
          {data.moneyEvents.length === 0 ? (
            <Empty>None.</Empty>
          ) : (
            <ul className="divide-y divide-gray-100" aria-label="Refunds and disputes">
              {data.moneyEvents.map((e) => (
                <li key={e.eventId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm">
                  {e.orgId && e.name ? (
                    <Link href={billingTab(e.orgId)} className="font-medium text-blue-700 hover:text-blue-900">
                      {e.name}
                    </Link>
                  ) : (
                    <span className="text-gray-700">A customer that isn’t an organization</span>
                  )}
                  <span className="text-gray-700">
                    <span aria-hidden="true">{e.kind === 'refund' ? '↩️' : '⚖️'}</span> {e.kind === 'refund' ? 'Refunded' : 'Disputed'}
                    {e.amountUsd !== null ? ` ${money(e.amountUsd)}${e.kind === 'refund' ? ' so far' : ''}` : ''} · {day(e.at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-gray-600">Nothing changes automatically: each is handled in Stripe.</p>
        </Panel>
      </div>

      <Panel emoji="🏛️" title="Organizations paying for others" id="billing-payers">
        {data.payers.length === 0 ? (
          <Empty>No organization pays for another.</Empty>
        ) : (
          <>
            <ul className="divide-y divide-gray-100" aria-label="Payers">
              {data.payers.map((p) => (
                <PayerRow key={p.orgId} payer={p} />
              ))}
            </ul>
            {data.payerCount > data.payers.length && (
              <p className="mt-2 text-xs text-gray-600">
                Showing the {data.payers.length} that pay for the most, of {data.payerCount.toLocaleString()}.
              </p>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}
