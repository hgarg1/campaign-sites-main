import Link from 'next/link';
import type { ReactNode } from 'react';
import type { PlanUsage } from '@/lib/billing/plan-usage';
import { formatBytes, formatUsd } from '@/lib/usage-format';

/**
 * BILL-5: the org's plan and how much of each limit it has used. A limit of null
 * is unlimited; 0 means the plan does not include it. The same component serves
 * the tenant's Usage page and the admin org Billing tab (`perspective`).
 */

type Key = keyof PlanUsage['limits'];
type Perspective = 'tenant' | 'admin';

const ROWS: Array<{ key: Key; emoji: string; label: string; format: (n: number) => string }> = [
  { key: 'sites', emoji: '🌐', label: 'Campaign websites', format: (n) => n.toLocaleString() },
  { key: 'customDomains', emoji: '🔗', label: 'Custom domains', format: (n) => n.toLocaleString() },
  { key: 'buildsPerMonth', emoji: '🏗️', label: 'Site builds this month', format: (n) => n.toLocaleString() },
  { key: 'llmBudgetUsdPerMonth', emoji: '🤖', label: 'AI cost this month', format: formatUsd },
  { key: 'storageBytes', emoji: '🖼️', label: 'Media stored', format: formatBytes },
];

const dateLabel = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function Badge({ tone, emoji, children }: { tone: 'green' | 'amber' | 'gray'; emoji: string; children: ReactNode }) {
  const tones = {
    green: 'border-green-200 bg-green-50 text-green-800',
    amber: 'border-amber-200 bg-amber-50 text-amber-900',
    gray: 'border-gray-200 bg-white text-gray-800',
  };
  return (
    <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>
      <span aria-hidden="true">{emoji}</span> {children}
    </span>
  );
}

/**
 * Standing in words. Online payment is not connected and nothing is refused while
 * payment is not enforced, so a plan that ended asks for a word with our team,
 * not a payment.
 */
function StandingBadge({ usage }: { usage: PlanUsage }) {
  const a = usage.account;
  // B14: Free is in good standing, but "Active" would suggest it builds.
  if (usage.plan.key === 'free') return <Badge tone="gray" emoji="🆓">Drafts only</Badge>;
  if (usage.standing === 'good') {
    if (!a) return <Badge tone="green" emoji="✅">In good standing</Badge>;
    return a.status === 'COMPED' ? (
      <Badge tone="green" emoji="✅">Arranged with our team</Badge>
    ) : (
      <Badge tone="green" emoji="✅">Active</Badge>
    );
  }
  if (usage.standing === 'grace') {
    return (
      <Badge tone="amber" emoji="⏳">
        Needs renewing{a?.graceEndsAt ? ` by ${dateLabel(a.graceEndsAt)}` : ''}
      </Badge>
    );
  }
  if (usage.overdue) return <Badge tone="amber" emoji="⛔">Unpaid</Badge>;
  return usage.enforce || usage.ended ? (
    <Badge tone="amber" emoji="⏹️">Plan ended</Badge>
  ) : (
    <Badge tone="gray" emoji="📞">Plan ended: contact our team</Badge>
  );
}

function Meter({ label, used, limit, format }: { label: string; used: number; limit: number; format: (n: number) => string }) {
  const pct = Math.min(100, Math.round((used / limit) * 100));
  const tone = pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-brand';
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-valuenow={Math.min(used, limit)}
      aria-valuetext={`${format(used)} of ${format(limit)}`}
      className="mt-2 h-2 overflow-hidden rounded-full bg-gray-100"
    >
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

function Row({ emoji, label, used, limit, format, billingHref }: { emoji: string; label: string; used: number; limit: number | null; format: (n: number) => string; billingHref: string | null }) {
  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="flex items-center gap-2 text-sm font-medium text-gray-700">
        <span aria-hidden="true">{emoji}</span>
        {label}
      </p>
      {limit === null ? (
        <p className="mt-1 text-lg font-semibold text-gray-900">
          {format(used)} <span className="text-sm font-normal text-gray-600">· unlimited</span>
        </p>
      ) : limit === 0 ? (
        <p className="mt-1 text-sm text-gray-700">
          {used > 0 && <span className="mr-1 text-lg font-semibold text-gray-900">{format(used)}</span>}
          Not included in the plan.
          {billingHref && (
            <>
              {' '}
              <Link href={billingHref} className="font-medium text-brand-700 hover:text-brand-900">
                See plans
              </Link>
            </>
          )}
        </p>
      ) : (
        <>
          <p className="mt-1 text-lg font-semibold text-gray-900">
            {format(used)} <span className="text-sm font-normal text-gray-600">of {format(limit)}</span>
          </p>
          <Meter label={label} used={used} limit={limit} format={format} />
        </>
      )}
    </li>
  );
}

/**
 * `billingHref`: where "See plans" goes; null shows no tenant links.
 * `perspective`: who is reading, for "your" vs "this organization".
 * `renewHint`: off on the billing page, which offers the plans itself.
 * `headingLevel`: 3 inside a page section that has its own h2.
 */
export function PlanMeters({
  usage,
  billingHref,
  perspective = 'tenant',
  renewHint = true,
  headingLevel = 2,
}: {
  usage: PlanUsage;
  billingHref: string | null;
  perspective?: Perspective;
  renewHint?: boolean;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const tenant = perspective === 'tenant';
  const a = usage.account;
  const pool = usage.pool;
  return (
    <section aria-labelledby="usage-plan" className="rounded-xl border border-gray-200 bg-gray-50 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading id="usage-plan" className="flex flex-wrap items-center gap-2 text-lg font-semibold text-gray-900">
          <span aria-hidden="true">📦</span> {usage.plan.name} plan <StandingBadge usage={usage} />
        </Heading>
        {billingHref && (
          <Link href={billingHref} className="text-sm font-medium text-brand-700 hover:text-brand-900">
            <span aria-hidden="true">💳</span> Plans and billing →
          </Link>
        )}
      </div>
      {a?.status === 'COMPED' && a.compedUntil && (
        <p className="mt-1 text-sm text-gray-700">
          {usage.standing === 'good' ? 'Arranged with our team until' : 'The plan arranged with our team ended on'} {dateLabel(a.compedUntil)}.
        </p>
      )}
      {usage.standing !== 'good' && (tenant || !usage.enforce) && (renewHint || !tenant) && (
        <p className="mt-1 text-sm text-gray-700">
          {!tenant
            ? usage.enforce
              ? ''
              : 'Nothing is refused while payment is not enforced.'
            : usage.billedThrough
              ? `${usage.enforce ? '' : 'Your sites, domains and forms keep working. '}The organization that pays for yours needs to renew its plan.`
              : usage.ended || usage.overdue ? (
                // A self-serve plan: an owner acts on the billing page, not our team.
                <>
                  {usage.enforce ? '' : 'Your sites, domains and forms keep working. '}
                  An owner of your organization can {usage.overdue ? 'pay the open invoice' : 'choose a plan'}
                  {billingHref ? (
                    <>
                      {' '}under{' '}
                      <Link href={billingHref} className="font-medium text-brand-700 hover:text-brand-900">
                        Plans and billing
                      </Link>
                    </>
                  ) : (
                    ' under Plans and billing'
                  )}
                  .
                </>
              ) : (
                <>
                  {usage.enforce ? '' : 'Your sites, domains and forms keep working. '}
                  <Link href="/contact" className="font-medium text-brand-700 hover:text-brand-900">
                    Contact our team
                  </Link>{' '}
                  to renew it.
                </>
              )}
        </p>
      )}
      {usage.billedThrough && (
        <p className="mt-1 text-sm text-gray-700">
          <span aria-hidden="true">🏛️</span> {tenant ? 'Your plan is paid for by an organization above yours.' : 'This plan is paid for by an organization above this one.'}
          {pool ? ` Builds and the AI budget are shared by ${pool.orgCount} organizations: the payer and the ones it pays for.` : ''}
        </p>
      )}
      {!usage.billedThrough && pool && pool.orgCount > 1 && (
        <p className="mt-1 text-sm text-gray-700">
          <span aria-hidden="true">🏛️</span> {tenant ? 'Your organization pays' : 'This organization pays'} for {pool.orgCount - 1}{' '}
          {pool.orgCount - 1 === 1 ? 'organization' : 'organizations'} below it. Builds and the AI budget are shared by all {pool.orgCount}.
        </p>
      )}
      {!usage.billedThrough && pool && pool.orgCount === 1 && (
        <p className="mt-1 text-sm text-gray-700">
          <span aria-hidden="true">🏛️</span>{' '}
          {tenant
            ? 'Builds and AI cost from organizations your organization paid for earlier this month still count toward your plan until the 1st (UTC).'
            : 'Builds and AI cost from organizations it paid for earlier this month still count toward its plan until the 1st (UTC).'}
        </p>
      )}
      <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Plan limits">
        {ROWS.map((r) => (
          <Row key={r.key} emoji={r.emoji} label={r.label} used={usage.used[r.key]} limit={usage.limits[r.key]} format={r.format} billingHref={billingHref} />
        ))}
        {pool && pool.buildsPerMonth !== null && (
          <Row emoji="🤝" label={pool.orgCount === 1 ? 'Builds this month, with organizations paid for earlier' : 'Shared builds this month'} used={pool.runs} limit={pool.buildsPerMonth} format={(n) => n.toLocaleString()} billingHref={billingHref} />
        )}
        {pool && pool.llmBudgetUsdPerMonth !== null && (
          <Row emoji="🤝" label={pool.orgCount === 1 ? 'AI cost this month, with organizations paid for earlier' : 'Shared AI cost this month'} used={pool.spentUsd} limit={pool.llmBudgetUsdPerMonth} format={formatUsd} billingHref={billingHref} />
        )}
      </ul>
      <p className="mt-3 text-xs text-gray-600">
        These figures count what the plan limits, from the 1st of each month (UTC): cancelled builds don&apos;t count toward builds, and builds and AI
        cost on sites deleted this month still do.{tenant && ' They can differ slightly from the totals below.'}
      </p>
    </section>
  );
}
