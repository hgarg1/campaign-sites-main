/**
 * @jest-environment node
 *
 * BILL-13/14: what the billing page and the tenant banner are told, by role (B7).
 */
type Row = Record<string, any>;
const NOW = new Date('2026-12-11T12:00:00Z');
const DAY = 86_400_000;

const state: { account: Row | null; usage: Row; ent: Row; stripe: Row | null; secret: string | null; portal: string | null | Error } = {
  account: null, usage: {}, ent: {}, stripe: null, secret: 'whsec_x', portal: 'bpc_1',
};
const invoicesList = jest.fn();
jest.mock('@/lib/database', () => ({ prisma: { billingAccount: { findUnique: jest.fn(async () => state.account) } } }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/billing/plan-usage', () => ({ planUsage: jest.fn(async (_o: string, view: string) => ({ ...state.usage, view })) }));
jest.mock('@/lib/billing/stripe', () => ({
  stripeClient: () => state.stripe,
  stripeWebhookSecret: () => state.secret,
  portalConfigurationId: jest.fn(async () => {
    if (state.portal instanceof Error) throw state.portal;
    return state.portal;
  }),
}));
jest.mock('@/lib/billing/entitlements', () => {
  const GB = 1024 ** 3;
  const plan = (key: string, name: string, price: number | null, selfServe: boolean, sortOrder: number, active = true) =>
    [key, { key, name, priceUsdMonthly: price, selfServe, active, sortOrder, limits: { sites: 1, customDomains: 0, buildsPerMonth: 20, llmBudgetUsdPerMonth: 100, storageBytes: 2 * GB }, features: {} }];
  return {
    FREE_PLAN: 'free',
    billingPlans: jest.fn(async () => new Map([
      plan('growth', 'Growth', 299, true, 2), plan('free', 'Free', 0, false, 0), plan('starter', 'Starter', 99, true, 1),
      plan('enterprise', 'Enterprise', null, false, 3), plan('old', 'Old', 49, true, 4, false),
    ] as never)),
    entitlements: jest.fn(async () => state.ent),
  };
});

import { planUsage } from '@/lib/billing/plan-usage';
import { INVOICES_FRESH_MS, billingStanding, billingSummary, clearInvoiceCacheForTests } from '@/lib/billing/summary';

const usage = (over: Row = {}) => ({ plan: { key: 'starter', name: 'Starter' }, standing: 'good', ended: false, billedThrough: false, pool: null, account: { status: 'ACTIVE' }, ...over });

beforeEach(() => {
  jest.clearAllMocks();
  clearInvoiceCacheForTests();
  state.account = { planKey: 'starter', status: 'ACTIVE', compReason: null, compedUntil: null, stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' };
  state.usage = usage();
  state.stripe = { invoices: { list: invoicesList } };
  state.secret = 'whsec_x';
  state.portal = 'bpc_1';
  invoicesList.mockResolvedValue({
    data: [
      { id: 'in_1', number: 'A-0001', created: 1765400000, total: 9900, status: 'paid', hosted_invoice_url: 'https://invoice.stripe.com/i/1' },
      { id: 'in_d', number: null, created: 1765500000, total: 9900, status: 'draft', hosted_invoice_url: null },
    ],
  });
});

describe('billingSummary', () => {
  it('an owner gets the account, invoices (no drafts), the plans on sale in order, and may change it', async () => {
    const s = await billingSummary('o1', 'OWNER');
    expect(s).toMatchObject({ canChange: true, online: 'on', paying: true, account: { arranged: false, subscribed: true, cancelled: false, hasCustomer: true }, invoicesFailed: false });
    // B14: Free is shown first, as where the org started; never bought.
    expect(s.plans.map((p) => p.key)).toEqual(['free', 'starter', 'growth', 'enterprise']);
    expect(s.invoices).toEqual([{ id: 'in_1', number: 'A-0001', created: new Date(1765400000 * 1000).toISOString(), totalUsd: 99, status: 'paid', url: 'https://invoice.stripe.com/i/1' }]);
    expect(invoicesList).toHaveBeenCalledWith({ customer: 'cus_1', limit: 6 });
    expect(planUsage).toHaveBeenCalledWith('o1', 'manager');
  });

  it('an admin sees the account and invoices but may not change the plan', async () => {
    expect(await billingSummary('o1', 'ADMIN')).toMatchObject({ canChange: false, account: { subscribed: true }, invoices: [{ id: 'in_1' }] });
  });

  it.each(['MEMBER', 'VIEWER'])('a %s gets the plan and usage only: no account, no invoices, no Stripe call', async (role) => {
    const s = await billingSummary('o1', role);
    // `paying` only, so the page never tells a paying org that nothing is charged.
    expect(s).toMatchObject({ canChange: false, account: null, invoices: null, paying: true });
    expect(planUsage).toHaveBeenCalledWith('o1', 'member');
    expect(invoicesList).not.toHaveBeenCalled();
  });

  it('a manager of an org billed through a payer gets no account or invoices (they are the payer’s)', async () => {
    state.usage = usage({ billedThrough: true, account: null });
    const s = await billingSummary('o1', 'OWNER');
    expect(s).toMatchObject({ account: null, invoices: null });
    expect(invoicesList).not.toHaveBeenCalled();
  });

  it('Free, an arranged plan and an ended subscription read as such', async () => {
    state.account = { planKey: 'free', status: 'NONE', compReason: null, compedUntil: null, stripeCustomerId: null, stripeSubscriptionId: null };
    state.usage = usage({ plan: { key: 'free', name: 'Free' } });
    expect((await billingSummary('o1', 'OWNER')).account).toEqual({ arranged: false, subscribed: false, cancelled: false, hasCustomer: false, enterpriseOffer: null });
    state.usage = usage();
    state.account = { planKey: 'growth', status: 'COMPED', compReason: 'SALES_CONTRACT', compedUntil: new Date(Date.now() + DAY), stripeCustomerId: null, stripeSubscriptionId: null };
    expect((await billingSummary('o1', 'OWNER')).account).toMatchObject({ arranged: true });
    // Phase 7: the test orgs Legacy became are arranged Starter.
    state.account = { planKey: 'starter', status: 'COMPED', compReason: 'INTERNAL_TEST', compedUntil: null, stripeCustomerId: null, stripeSubscriptionId: null };
    expect((await billingSummary('o1', 'OWNER')).account).toMatchObject({ arranged: true });
    state.account = { planKey: 'growth', status: 'COMPED', compReason: 'SALES_CONTRACT', compedUntil: new Date(Date.now() - DAY), stripeCustomerId: null, stripeSubscriptionId: null };
    expect((await billingSummary('o1', 'OWNER')).account).toMatchObject({ arranged: false });
    state.account = { planKey: 'growth', status: 'CANCELED', compReason: null, compedUntil: null, stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' };
    expect(await billingSummary('o1', 'OWNER')).toMatchObject({ paying: false, account: { subscribed: false, cancelled: true, hasCustomer: true } });
  });

  it('BILL-18: the Enterprise price our team set shows until it is being paid', async () => {
    const offered = { enterprisePriceId: 'price_ent', enterpriseAmountCents: 1_200_000, enterpriseInterval: 'year' };
    state.account = { planKey: 'free', status: 'NONE', compReason: null, compedUntil: null, stripeCustomerId: null, stripeSubscriptionId: null, ...offered };
    expect((await billingSummary('o1', 'OWNER')).account?.enterpriseOffer).toEqual({ amountUsd: 12_000, interval: 'year' });
    state.account = { planKey: 'enterprise', status: 'ACTIVE', compReason: null, compedUntil: null, stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1', ...offered };
    expect((await billingSummary('o1', 'OWNER')).account?.enterpriseOffer).toBeNull();
    // Paying for another plan through Stripe: the subscription moves with our team, so no button for it.
    state.account = { ...state.account, planKey: 'starter' };
    expect((await billingSummary('o1', 'OWNER')).account?.enterpriseOffer).toBeNull();
    // Members never see the account, so never the price.
    expect((await billingSummary('o1', 'MEMBER')).account).toBeNull();
  });

  it('an org with no account row reads the default plan (Free)', async () => {
    state.account = null;
    state.usage = usage({ plan: { key: 'free', name: 'Free' } });
    expect(await billingSummary('o1', 'OWNER')).toMatchObject({ paying: false, account: { arranged: false, subscribed: false, cancelled: false, hasCustomer: false } });
  });

  it('is off without Stripe, without the webhook secret, or before the catalogue sync', async () => {
    state.secret = null;
    expect((await billingSummary('o1', 'OWNER')).online).toBe('off');
    state.secret = 'whsec_x';
    state.portal = null;
    expect((await billingSummary('o1', 'OWNER')).online).toBe('off');
    state.stripe = null;
    const s = await billingSummary('o1', 'OWNER');
    expect(s).toMatchObject({ online: 'off', invoices: null, invoicesFailed: false });
  });

  it('a Stripe failure is "unknown", not "not connected" (the page must not say nothing is charged)', async () => {
    state.portal = new Error('Stripe is down');
    expect(await billingSummary('o1', 'MEMBER')).toMatchObject({ online: 'unknown', paying: true });
  });

  it('a Stripe failure on invoices says so instead of failing the page', async () => {
    invoicesList.mockRejectedValueOnce(new Error('boom'));
    expect(await billingSummary('o1', 'OWNER')).toMatchObject({ invoices: null, invoicesFailed: true, account: { subscribed: true } });
  });

  it('LIVE-12: an open page refreshing does not ask Stripe each time; a change to the account asks at once', async () => {
    const now = jest.spyOn(Date, 'now');
    const at = (ms: number) => now.mockReturnValue(NOW.getTime() + ms);
    state.account = { ...state.account, updatedAt: new Date(NOW.getTime() - DAY) };
    at(0);
    await billingSummary('o1', 'OWNER');
    at(INVOICES_FRESH_MS - 1);
    expect(await billingSummary('o1', 'OWNER')).toMatchObject({ invoices: [{ id: 'in_1' }] });
    expect(invoicesList).toHaveBeenCalledTimes(1);
    at(INVOICES_FRESH_MS + 1);
    await billingSummary('o1', 'OWNER');
    expect(invoicesList).toHaveBeenCalledTimes(2);
    // The webhook updated the account (a payment, a plan change): the list is read again.
    state.account = { ...state.account, updatedAt: new Date(NOW.getTime()) };
    at(INVOICES_FRESH_MS + 2);
    await billingSummary('o1', 'OWNER');
    expect(invoicesList).toHaveBeenCalledTimes(3);
    now.mockRestore();
  });

  it('a failed invoice list is not kept: the next refresh asks again', async () => {
    invoicesList.mockRejectedValueOnce(new Error('boom'));
    await billingSummary('o1', 'OWNER');
    expect(await billingSummary('o1', 'OWNER')).toMatchObject({ invoicesFailed: false, invoices: [{ id: 'in_1' }] });
    expect(invoicesList).toHaveBeenCalledTimes(2);
  });
});

describe('billingStanding', () => {
  const ent = (over: Row = {}) => ({
    organizationId: 'o1', payerOrgId: 'o1', plan: { key: 'growth', name: 'Growth' }, status: 'ACTIVE', standing: 'good', ended: false, enforce: false,
    compedUntil: null, graceEndsAt: null, ...over,
  });

  it('grace is "overdue" only when a payment is; otherwise the plan is ending (B4)', async () => {
    const grace = new Date(NOW.getTime() + 5 * DAY);
    for (const status of ['CANCELED', 'COMPED', 'NONE']) {
      state.ent = ent({ status, standing: 'grace', graceEndsAt: grace });
      expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: 'ending', until: grace.toISOString() });
    }
  });

  it('unpaid after its grace is its own kind, not "no plan"', async () => {
    for (const status of ['PAST_DUE', 'UNPAID']) {
      state.ent = ent({ status, standing: 'lapsed', ended: true });
      expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: 'unpaid' });
    }
  });

  it('good standing shows nothing', async () => {
    state.ent = ent();
    expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: null, until: null });
  });

  it('B14: Free is its own kind, for everyone, its payer’s included', async () => {
    state.ent = ent({ plan: { key: 'free', name: 'Free' }, status: 'NONE' });
    expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: 'free', canChange: true, until: null });
    expect(await billingStanding('o1', 'MEMBER', NOW)).toMatchObject({ kind: 'free', canChange: false });
    state.ent = ent({ payerOrgId: 'payer', plan: { key: 'free', name: 'Free' }, status: 'NONE' });
    expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: 'free', billedThrough: true, canChange: false });
  });

  it('past due tells owners and admins the date; members get no date', async () => {
    const grace = new Date(NOW.getTime() + 5 * DAY);
    state.ent = ent({ status: 'PAST_DUE', standing: 'grace', graceEndsAt: grace });
    expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: 'past_due', until: grace.toISOString(), canChange: true });
    expect(await billingStanding('o1', 'ADMIN', NOW)).toMatchObject({ kind: 'past_due', until: grace.toISOString(), canChange: false });
    expect(await billingStanding('o1', 'MEMBER', NOW)).toMatchObject({ kind: 'past_due', until: null, canChange: false });
  });

  it('an ended plan is lapsed and says so', async () => {
    state.ent = ent({ status: 'CANCELED', standing: 'lapsed', ended: true });
    expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: 'lapsed', ended: true, planName: 'Growth' });
  });

  it('a plan our team arranged warns its managers in the last two weeks only', async () => {
    state.ent = ent({ status: 'COMPED', compedUntil: new Date(NOW.getTime() + 10 * DAY) });
    state.account = { compReason: 'SALES_CONTRACT' };
    expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: 'comp_ending', arranged: true });
    state.account = { compReason: null };
    expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: 'comp_ending', arranged: false });
    expect(await billingStanding('o1', 'MEMBER', NOW)).toMatchObject({ kind: null });
    state.ent = ent({ status: 'COMPED', compedUntil: new Date(NOW.getTime() + 20 * DAY) });
    expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: null });
    state.ent = ent({ status: 'COMPED', compedUntil: null });
    expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: null });
  });

  it('an org billed through a payer is told about the payer, with no dates and no button', async () => {
    state.ent = ent({ payerOrgId: 'payer', status: 'PAST_DUE', standing: 'grace', graceEndsAt: new Date(NOW.getTime() + DAY) });
    expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: 'past_due', billedThrough: true, until: null, canChange: false });
    state.ent = ent({ payerOrgId: 'payer', status: 'COMPED', compedUntil: new Date(NOW.getTime() + DAY) });
    expect(await billingStanding('o1', 'OWNER', NOW)).toMatchObject({ kind: null });
  });
});
