import Link from 'next/link';
import { PLAN_SUMMARIES } from '@/lib/plans';

/**
 * BILL-1: the three plans, in the words of /pricing. No plan is marked as the
 * org's own and nothing here takes payment: until billing is connected
 * (docs/BILLING_PLAN.md) a plan is set up with us.
 */
export function PlanCatalog() {
  return (
    <ul className="grid gap-4 md:grid-cols-3" aria-label="Plans">
      {PLAN_SUMMARIES.map((plan) => (
        <li
          key={plan.name}
          className={`flex flex-col rounded-xl border p-5 ${plan.popular ? 'border-brand-300 bg-brand-50' : 'border-gray-200 bg-white'}`}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-bold text-gray-900">
              <span aria-hidden="true">{plan.emoji}</span>
              {plan.name}
            </h3>
            {plan.popular && (
              <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-medium text-white">
                <span aria-hidden="true">⭐</span> Most popular
              </span>
            )}
          </div>
          <p className="text-2xl font-bold text-gray-900">
            {plan.price}
            {plan.cadence && <span className="text-sm font-normal text-gray-600">{plan.cadence}</span>}
          </p>
          <p className="mt-1 text-sm text-gray-600">{plan.tagline}</p>
          <ul className="mt-4 flex-1 space-y-1.5">
            {plan.highlights.map((h) => (
              <li key={h} className="flex items-start gap-2 text-sm text-gray-700">
                <span aria-hidden="true">✅</span>
                {h}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/**
 * BILL-1: what is true today for every org: nothing is charged here, and a plan arranged
 * with our team (invoiced directly) is unchanged. It must not tell such an org it has none.
 */
export function NoSubscriptionNotice({ orgId }: { orgId: string }) {
  return (
    <div className="rounded-lg border border-brand-200 bg-brand-50 p-4">
      <p className="flex items-center gap-2 font-semibold text-brand-900">
        <span aria-hidden="true">📦</span>
        Online billing isn&apos;t connected yet
      </p>
      <p className="mt-1 text-sm text-brand-800">
        Nothing is being charged here. Any plan you arranged with our team is unchanged and invoiced directly. Your
        sites, domains and forms keep working as they do today. To choose or change a plan, contact our team.
      </p>
      <div className="mt-3 flex flex-wrap gap-3 text-sm font-medium">
        <Link href="/contact" className="rounded-lg bg-brand px-3 py-1.5 text-white hover:bg-brand-700">
          <span aria-hidden="true">✉️</span> Contact our team
        </Link>
        <Link href={`/tenant/${orgId}/usage`} className="rounded-lg border border-brand-300 bg-white px-3 py-1.5 text-brand-700 hover:bg-brand-50">
          <span aria-hidden="true">💾</span> See this month&apos;s usage
        </Link>
        <Link href="/pricing" className="px-1 py-1.5 text-brand-700 hover:text-brand-900">
          Compare plans in detail →
        </Link>
      </div>
    </div>
  );
}
