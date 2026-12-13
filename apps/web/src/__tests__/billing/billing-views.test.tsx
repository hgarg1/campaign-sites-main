/**
 * @jest-environment node
 *
 * BILL-5/13/14: the billing views. They once drew a "Pro $49" plan, a Visa card ending
 * 4242 and invoices from 2024; nothing here may be invented.
 */
import { renderToStaticMarkup } from 'react-dom/server';

import { BillingLinkCard } from '@/components/tenant/billing/BillingLinkCard';
import { bannerText } from '@/components/tenant/billing/StandingBanner';
import { PlanMeters } from '@/components/tenant/billing/PlanMeters';
import type { PlanUsage } from '@/lib/billing/plan-usage';
import type { BillingStanding } from '@/lib/billing/summary';

/** Markup as read: tags dropped, entities decoded. */
const text = (html: string) =>
  html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

describe('the Settings billing tab (BILL-13)', () => {
  const card = renderToStaticMarkup(<BillingLinkCard orgId="org_1" />);

  it('points to the billing page and usage, and invents nothing', () => {
    expect(card).toContain('href="/tenant/org_1/settings/billing"');
    expect(card).toContain('href="/tenant/org_1/usage"');
    for (const fake of ['Pro Plan', '$49', '4242', 'INV-2024', 'Nothing is being charged']) expect(card).not.toContain(fake);
  });

  it('keeps every decorative emoji away from screen readers', () => {
    const announced = card.replace(/<span aria-hidden="true">[^<]*<\/span>/g, '');
    expect(announced).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe('the tenant billing banner (BILL-14)', () => {
  const base = { kind: null, arranged: false, planName: 'Growth', ended: false, enforce: false, billedThrough: false, canChange: true, until: null } as const;
  const say = (over: Partial<BillingStanding>) => bannerText({ ...base, ...over } as BillingStanding)!;

  it('says nothing in good standing', () => {
    expect(bannerText({ ...base })).toBeNull();
  });

  it('past due: the owner is asked to update payment by the date; others are told who must', () => {
    expect(say({ kind: 'past_due', until: '2026-12-24T00:00:00.000Z' })).toMatchObject({ emoji: '⚠️', tone: 'amber', body: 'Update the payment details by December 24 to keep your Growth plan.' });
    expect(say({ kind: 'past_due', canChange: false }).body).toBe('An owner of your organization needs to update the payment details.');
    expect(say({ kind: 'past_due', billedThrough: true, canChange: false }).title).toMatch(/pays for yours/);
  });

  it('unpaid after its grace: paid features are off until the invoice is paid, and who pays it', () => {
    const owner = say({ kind: 'unpaid', ended: true });
    expect(owner).toMatchObject({ emoji: '⛔', tone: 'red', title: 'Your Growth plan hasn’t been paid.' });
    expect(owner.body).toMatch(/^Your sites, domains and forms keep working\. Paid features are off .* Under Plans and billing, you can pay it\.$/);
    expect(bannerText({ ...base, kind: 'unpaid', ended: true }, true)!.body).toMatch(/You can pay it below\.$/);
    expect(say({ kind: 'unpaid', canChange: false }).body).toMatch(/An owner of your organization can pay it\.$/);
  });

  it('a plan ending in its grace (cancelled, not overdue) says when, and that nothing changes until then', () => {
    expect(say({ kind: 'ending', until: '2026-12-20T00:00:00.000Z' })).toMatchObject({ emoji: '⏳', title: 'Your Growth plan ends on December 20.' });
    expect(say({ kind: 'ending' }).body).toBe('Nothing changes until then. Under Plans and billing, you can choose a plan to keep paid features.');
    expect(say({ kind: 'ending', canChange: false }).body).toBe('Nothing changes until then. An owner of your organization can choose a plan to keep paid features.');
  });

  it('lapsed says what still works and who can choose a plan; an ended plan says paid features are off', () => {
    const off = say({ kind: 'lapsed', ended: true });
    expect(off).toMatchObject({ emoji: '⛔', tone: 'red', title: 'Your Growth plan has ended.' });
    expect(off.body).toMatch(/^Your sites, domains and forms keep working\. Paid features are off/);
    expect(say({ kind: 'lapsed', enforce: true }).body).toMatch(/^New builds and AI actions are paused\. Your sites, domains and forms stay live\. Under Plans and billing, you can choose a plan/);
    expect(say({ kind: 'lapsed', canChange: false }).body).toMatch(/An owner of your organization can choose a plan\.$/);
    expect(say({ kind: 'lapsed' }).title).toBe('Your organization has no active plan.');
  });

  it('B14: Free says it is for drafts and who chooses a plan; through a payer, its owners do', () => {
    const free = say({ kind: 'free' });
    expect(free).toMatchObject({ emoji: '🆓', tone: 'blue', title: 'You’re on the Free plan, for drafts.' });
    expect(free.body).toBe('Edit your site as much as you like. Building it, writing with AI and publishing need a paid plan. Under Plans and billing, you can choose one.');
    expect(bannerText({ ...base, kind: 'free' }, true)!.body).toMatch(/You can choose one below\.$/);
    expect(say({ kind: 'free', canChange: false }).body).toMatch(/An owner of your organization can choose one\.$/);
    const payer = say({ kind: 'free', billedThrough: true, canChange: false });
    expect(payer.title).toBe('The organization that pays for yours is on the Free plan.');
    expect(payer.body).not.toMatch(/you can|An owner of your organization/i);
  });

  it('a plan our team arranged ending soon is extended through our team; one not arranged is replaced by choosing a plan', () => {
    const arranged = say({ kind: 'comp_ending', arranged: true, until: '2026-12-20T00:00:00.000Z' });
    expect(arranged.title).toBe('The plan arranged with our team ends on December 20.');
    expect(arranged.body).toBe('Contact our team to extend it. After December 20, you can choose a plan under Plans and billing.');
    expect(say({ kind: 'comp_ending', until: '2026-12-20T00:00:00.000Z' }).body).toMatch(/^Under Plans and billing, you can choose a plan/);
    expect(bannerText({ ...base, kind: 'comp_ending', arranged: true, until: '2026-12-20T00:00:00.000Z' }, true)!.body).toBe('Contact our team to extend it. After December 20, you can choose a plan below.');
    expect(bannerText({ ...base, kind: 'comp_ending', until: null })).toBeNull();
  });

  it('an org billed through is told about its payer, never asked to act', () => {
    for (const kind of ['past_due', 'unpaid', 'ending', 'lapsed'] as const) {
      const b = say({ kind, billedThrough: true, canChange: false });
      expect(b.title).toMatch(/pays for yours/);
      expect(b.body).not.toMatch(/you can|An owner of your organization/i);
    }
  });
});

describe('plan meters on the Usage page (BILL-5)', () => {
  const GB = 1024 ** 3;
  const usage = (over: Partial<PlanUsage> = {}): PlanUsage => ({
    plan: { key: 'starter', name: 'Starter', priceUsdMonthly: 99 },
    enforce: false,
    standing: 'good',
    ended: false,
    overdue: false,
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

  it('B14: Free reads as drafts only, never "Active"', () => {
    const free = renderToStaticMarkup(<PlanMeters usage={usage({ plan: { key: 'free', name: 'Free', priceUsdMonthly: 0 }, account: { ...usage().account!, status: 'NONE' } })} billingHref={null} />);
    expect(free).toContain('<span aria-hidden="true">🆓</span> Drafts only');
    expect(free).not.toMatch(/>Active<|In good standing/);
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

  it('a self-serve plan that ended or went unpaid points to an owner on the billing page, not our team (BILL-13)', () => {
    const href = '/tenant/org_1/settings/billing';
    const ended = text(renderToStaticMarkup(<PlanMeters usage={usage({ standing: 'lapsed', ended: true, account: null })} billingHref={href} />));
    expect(ended).toContain('Plan ended');
    expect(ended).toContain('An owner of your organization can choose a plan under Plans and billing.');
    expect(ended).not.toContain('Contact our team');
    const unpaid = renderToStaticMarkup(<PlanMeters usage={usage({ standing: 'lapsed', ended: true, overdue: true })} billingHref={href} />);
    expect(text(unpaid)).toContain('Unpaid');
    expect(text(unpaid)).toContain('An owner of your organization can pay the open invoice under Plans and billing.');
    expect(unpaid).toContain(`href="${href}"`);
    expect(text(unpaid)).not.toContain('Plan ended');
  });

  it('nests its heading under the page’s own when asked', () => {
    expect(renderToStaticMarkup(<PlanMeters usage={usage()} billingHref={null} headingLevel={3} />)).toMatch(/<h3 id="usage-plan"/);
    expect(renderToStaticMarkup(<PlanMeters usage={usage()} billingHref={null} />)).toMatch(/<h2 id="usage-plan"/);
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
