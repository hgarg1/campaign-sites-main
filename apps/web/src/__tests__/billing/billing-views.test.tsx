/**
 * @jest-environment node
 *
 * BILL-1: until billing is connected, the billing views say so. They used to
 * draw a "Pro $49" plan, a Visa card ending 4242 and invoices from 2024.
 */
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'org_1' }) }));
jest.mock('@/components/tenant/shared', () => ({
  TenantLayout: ({ children, title }: { children: ReactNode; title: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

import BillingPage from '@/app/tenant/[id]/settings/billing/page';
import { NoSubscriptionNotice, PlanCatalog } from '@/components/tenant/billing/PlanCatalog';
import { PlanMeters } from '@/components/tenant/billing/PlanMeters';
import type { PlanUsage } from '@/lib/billing/plan-usage';

describe('billing views before billing is connected (BILL-1)', () => {
  const page = renderToStaticMarkup(<BillingPage />);

  it('invents no plan, card, invoice or button that does nothing', () => {
    for (const fake of ['Pro Plan', '$49', '4242', 'INV-2024', 'Next billing', 'Cancel Subscription', 'Switch to']) {
      expect(page).not.toContain(fake);
    }
    expect(page).not.toContain('<button');
  });

  it('says nothing is charged here, without telling an invoiced customer it has no plan', () => {
    expect(page).toContain('Online billing isn’t connected yet'.replace('’', '&#x27;'));
    expect(page).toContain('Nothing is being charged here');
    expect(page).toContain('Any plan you arranged with our team is unchanged and invoiced directly');
    expect(page).not.toMatch(/no subscription/i);
    expect(page).not.toMatch(/no invoices/i);
    expect(page).toContain('Invoices for a plan arranged with our team are sent to you directly');
  });

  it('shows the three plans at their /pricing prices', () => {
    const plans = renderToStaticMarkup(<PlanCatalog />);
    expect(plans).toContain('$99');
    expect(plans).toContain('$299');
    expect(plans).toContain('Custom');
    expect(plans).toContain('Most popular');
  });

  it('links to sales, this org’s usage and the full comparison', () => {
    const notice = renderToStaticMarkup(<NoSubscriptionNotice orgId="org_1" />);
    expect(notice).toContain('href="/contact"');
    expect(notice).toContain('href="/tenant/org_1/usage"');
    expect(notice).toContain('href="/pricing"');
  });

  it('keeps every decorative emoji away from screen readers', () => {
    // Strip the hidden spans; no emoji may be left for a screen reader to announce.
    const announced = page.replace(/<span aria-hidden="true">[^<]*<\/span>/g, '');
    expect(announced).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(page).toMatch(/<span aria-hidden="true">💳<\/span>/);
  });
});

describe('plan meters on the Usage page (BILL-5)', () => {
  const GB = 1024 ** 3;
  const usage = (over: Partial<PlanUsage> = {}): PlanUsage => ({
    plan: { key: 'starter', name: 'Starter', priceUsdMonthly: 99 },
    enforce: false,
    standing: 'good',
    billedThrough: false,
    limits: { sites: 1, customDomains: 0, buildsPerMonth: 20, llmBudgetUsdPerMonth: 100, storageBytes: null },
    used: { sites: 1, customDomains: 0, buildsPerMonth: 17, llmBudgetUsdPerMonth: 12.5, storageBytes: 3 * GB },
    pool: null,
    account: { status: 'ACTIVE', compedUntil: null, graceEndsAt: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, pendingPlanKey: null },
    ...over,
  });
  const meters = renderToStaticMarkup(<PlanMeters usage={usage()} billingHref="/tenant/org_1/settings/billing" />);

  it('shows each limit as used of allowed, with a meter a screen reader can read', () => {
    expect(meters).toContain('Starter plan');
    expect(meters).toMatch(/aria-label="Site builds this month"[^>]*aria-valuemax="20"[^>]*aria-valuenow="17"[^>]*aria-valuetext="17 of 20"/);
    expect(meters).toMatch(/aria-valuetext="\$12\.50 of \$100\.00"/);
  });

  it('says unlimited and not included in words, and links a not-included limit to the plans', () => {
    expect(meters).toContain('3.0 GB');
    expect(meters).toContain('· unlimited');
    expect(meters).toContain('Not included in the plan.');
    expect(meters).toContain('href="/tenant/org_1/settings/billing"');
  });

  it('shows usage above a limit of 0 rather than hiding it', () => {
    const over = renderToStaticMarkup(
      <PlanMeters usage={usage({ used: { sites: 1, customDomains: 2, buildsPerMonth: 0, llmBudgetUsdPerMonth: 0, storageBytes: 0 } })} billingHref={null} />,
    );
    expect(over).toMatch(/>2<\/span>Not included in the plan\./);
  });

  it('marks a full meter red and a nearly full one amber', () => {
    expect(meters).toMatch(/bg-red-500/); // 1 of 1 sites
    expect(meters).toMatch(/bg-amber-500/); // 17 of 20 builds
  });

  it('a plan arranged with our team reads as arranged, not free', () => {
    const comped = renderToStaticMarkup(
      <PlanMeters usage={usage({ account: { ...usage().account!, status: 'COMPED', compedUntil: '2027-06-30T23:59:59.000Z' } })} billingHref={null} />,
    );
    expect(comped).toContain('Arranged with our team');
    expect(comped).toContain('Arranged with our team until June 30, 2027.');
    expect(comped).not.toMatch(/Included by our team|\bfree\b/i);
  });

  it('says when an organization above pays, counting the payer in the shared pool', () => {
    const pooled = renderToStaticMarkup(
      <PlanMeters
        usage={usage({ billedThrough: true, account: null, pool: { orgCount: 3, buildsPerMonth: 50, llmBudgetUsdPerMonth: 500, runs: 40, spentUsd: 120 } })}
        billingHref={null}
      />,
    );
    expect(pooled).toContain('Your plan is paid for by an organization above yours.');
    expect(pooled).toContain('shared by 3 organizations: the payer and the ones it pays for');
    expect(pooled).toMatch(/aria-valuetext="40 of 50"/);
    expect(pooled).not.toContain('href=');
  });

  it('tells a payer how many it pays for, and speaks of "this organization" to an admin', () => {
    const payer = renderToStaticMarkup(
      <PlanMeters usage={usage({ pool: { orgCount: 3, buildsPerMonth: 50, llmBudgetUsdPerMonth: 500, runs: 40, spentUsd: 120 } })} billingHref={null} perspective="admin" />,
    );
    expect(payer).toContain('This organization pays for 2 organizations below it.');
    expect(payer).not.toMatch(/\byour\b/i);
  });

  it('asks for no payment while there is no way to pay: a plan that ended says to contact our team', () => {
    const lapsed = renderToStaticMarkup(<PlanMeters usage={usage({ standing: 'lapsed', account: null })} billingHref={null} />);
    expect(lapsed).toContain('Plan ended: contact our team');
    expect(lapsed).toContain('Your sites, domains and forms keep working.');
    expect(lapsed).toContain('href="/contact"');
    expect(lapsed).not.toMatch(/payment|No active plan/i);
    const grace = renderToStaticMarkup(
      <PlanMeters usage={usage({ standing: 'grace', account: { ...usage().account!, status: 'PAST_DUE', graceEndsAt: '2026-12-24T00:00:00.000Z' } })} billingHref={null} />,
    );
    expect(grace).toContain('Needs renewing by December 24, 2026');
    expect(grace).toContain('href="/contact"');
  });

  it('a payer whose last member left this month explains the month it still carries, without counting', () => {
    const solo = usage({ pool: { orgCount: 1, buildsPerMonth: 50, llmBudgetUsdPerMonth: 500, runs: 40, spentUsd: 120 } });
    const tenantView = renderToStaticMarkup(<PlanMeters usage={solo} billingHref={null} />);
    expect(tenantView).toContain('Builds and AI cost from organizations your organization paid for earlier this month still count toward your plan until the 1st (UTC).');
    expect(tenantView).toContain('Builds this month, with organizations paid for earlier');
    expect(tenantView).not.toMatch(/pays for 0|all 1\b|Shared builds/);
    const adminView = renderToStaticMarkup(<PlanMeters usage={solo} billingHref={null} perspective="admin" />);
    expect(adminView).toContain('organizations it paid for earlier this month still count toward its plan');
  });

  it('a plan paid for above says who must renew it, and a member sees no account detail in the badge', () => {
    const through = renderToStaticMarkup(<PlanMeters usage={usage({ standing: 'lapsed', billedThrough: true, account: null })} billingHref={null} />);
    expect(through).toContain('The organization that pays for yours needs to renew its plan.');
    expect(through).not.toContain('href="/contact"');
    const member = renderToStaticMarkup(<PlanMeters usage={usage({ account: null })} billingHref={null} />);
    expect(member).toContain('In good standing');
    expect(member).not.toMatch(/Arranged with our team|>Active</);
  });

  it('keeps every decorative emoji away from screen readers', () => {
    for (const html of [meters, renderToStaticMarkup(<PlanMeters usage={usage({ standing: 'lapsed' })} billingHref={null} perspective="admin" />)]) {
      const announced = html.replace(/<span aria-hidden="true">[^<]*<\/span>/g, '');
      expect(announced).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});
