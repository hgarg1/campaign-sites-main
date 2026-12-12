/**
 * @jest-environment node
 *
 * BILL-18: an organization's own Enterprise price, paid through Checkout (Stripe Managed
 * Payments, B10). Never for an org a payer pays for or one already paying through Stripe; the
 * price names the plan and the org; a new price archives the old one and closes an open
 * checkout; the owners are told; the checks are made again under the account lock.
 */
type Row = Record<string, any>;

const state = { account: null as Row | null, org: { name: 'Smith for Senate', deletedAt: null as Date | null }, plan: { active: true, name: 'Enterprise' } as Row | null, payer: false };
const UPDATED = new Date('2026-12-01T00:00:00Z');

let inTx = false;
const db: Record<string, any> = {
  organization: { findUnique: jest.fn(async () => state.org) },
  billingPlan: { findUnique: jest.fn(async () => state.plan) },
  billingAccount: {
    findUnique: jest.fn(async () => state.account),
    findUniqueOrThrow: jest.fn(async () => state.account),
    update: jest.fn(async ({ data }: Row) => Object.assign(state.account!, data)),
    updateMany: jest.fn(async ({ where, data }: Row) => {
      if (state.account?.enterprisePriceId !== where.enterprisePriceId) return { count: 0 };
      Object.assign(state.account!, data);
      return { count: 1 };
    }),
  },
  $executeRaw: jest.fn(async () => 1),
  $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => {
    inTx = true;
    try {
      return await fn(db);
    } finally {
      inTx = false;
    }
  }),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
const notifyOrgAdmins = jest.fn(async (_n: Row) => ({ sent: true }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: (n: Row) => notifyOrgAdmins(n) }));
const expireOpenCheckout = jest.fn(async (_s: unknown, _o: string) => undefined);
jest.mock('@/lib/billing/checkout', () => ({ expireOpenCheckout: (s: unknown, o: string) => expireOpenCheckout(s, o) }));
const validPayer = jest.fn(async (_o: string, _p: string, _db: unknown) => state.payer);
jest.mock('@/lib/billing/entitlements', () => ({ validPayer: (o: string, p: string, d: unknown) => validPayer(o, p, d) }));
jest.mock('@/lib/billing/admin', () => ({
  ensureAccount: jest.fn(async () => state.account),
  hasLiveStripe: (a: Row) => !!a?.stripeSubscriptionId && ['ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID', 'INCOMPLETE'].includes(a.status),
}));
jest.mock('@/lib/billing/stripe-sync', () => ({ BILLING_ACCOUNT_LOCK: 1 }));

import { offerEnterprise, offeredPrice, withdrawEnterprise } from '@/lib/billing/enterprise';

const products: Row[] = [];
const stripe = {
  products: {
    list: jest.fn(() => ({
      async *[Symbol.asyncIterator]() {
        yield* products;
      },
    })),
    create: jest.fn(async (p: Row, _o: Row) => ({ id: 'prod_ent', active: true, tax_code: 'txcd_10103001', ...p })),
    update: jest.fn(async (id: string, p: Row) => ({ id, ...p })),
  },
  prices: {
    create: jest.fn(async (p: Row, _o: Row) => ({ id: 'price_new', ...p })),
    update: jest.fn(async (id: string, p: Row) => ({ id, ...p })),
    retrieve: jest.fn(),
  },
} as any;

beforeEach(() => {
  jest.clearAllMocks();
  products.length = 0;
  state.account = { organizationId: 'org1', updatedAt: UPDATED, status: 'COMPED', planKey: 'legacy', billedByOrgId: null, stripeSubscriptionId: null, enterprisePriceId: null, enterpriseAmountCents: null, enterpriseInterval: null };
  state.org = { name: 'Smith for Senate', deletedAt: null };
  state.plan = { active: true, name: 'Enterprise' };
  state.payer = false;
});

describe('offerEnterprise', () => {
  it('makes the org’s price, records it, closes an open checkout and tells the owners', async () => {
    const r = await offerEnterprise(stripe, 'org1', { amountUsd: 12000, interval: 'year' });
    expect(r).toMatchObject({ ok: true, changes: { priceId: 'price_new', amountUsd: 12000, interval: 'year', previous: null } });
    expect(stripe.products.create).toHaveBeenCalledWith(
      expect.objectContaining({ tax_code: 'txcd_10103001', metadata: { planKey: 'enterprise', app: 'campaignsites' } }),
      { idempotencyKey: 'campaignsites-product-enterprise' },
    );
    expect(stripe.prices.create).toHaveBeenCalledWith(
      expect.objectContaining({
        product: 'prod_ent',
        currency: 'usd',
        unit_amount: 1_200_000,
        recurring: { interval: 'year' },
        tax_behavior: 'exclusive',
        metadata: { planKey: 'enterprise', organizationId: 'org1', app: 'campaignsites' },
      }),
      { idempotencyKey: `campaignsites-enterprise-org1-1200000-year-${UPDATED.getTime()}` },
    );
    expect(state.account).toMatchObject({ enterprisePriceId: 'price_new', enterpriseAmountCents: 1_200_000, enterpriseInterval: 'year' });
    expect(expireOpenCheckout).toHaveBeenCalledWith(stripe, 'org1');
    expect(notifyOrgAdmins).toHaveBeenCalledWith(expect.objectContaining({
      type: 'BILLING_NOTICE',
      organizationId: 'org1',
      roles: ['OWNER'],
      body: expect.stringContaining('$12,000 a year, plus any applicable tax'),
    }));
  });

  it('uses the Enterprise product already in Stripe, and archives the price it replaces', async () => {
    products.push({ id: 'prod_other', metadata: { planKey: 'starter', app: 'campaignsites' } }, { id: 'prod_ent', active: true, tax_code: 'txcd_10103001', metadata: { planKey: 'enterprise', app: 'campaignsites' } });
    Object.assign(state.account!, { enterprisePriceId: 'price_old', enterpriseAmountCents: 100_000, enterpriseInterval: 'month' });
    const r = await offerEnterprise(stripe, 'org1', { amountUsd: 1500, interval: 'month' });
    expect(r).toMatchObject({ ok: true, changes: { previous: { priceId: 'price_old', amountCents: 100_000, interval: 'month' } } });
    expect(stripe.products.create).not.toHaveBeenCalled();
    expect(stripe.prices.update).toHaveBeenCalledWith('price_old', { active: false });
  });

  it('refuses a bad amount or interval, a deleted org and a retired plan, before Stripe', async () => {
    for (const body of [{ amountUsd: 0, interval: 'year' }, { amountUsd: 12.5, interval: 'year' }, { amountUsd: 250_001, interval: 'year' }, { amountUsd: '100', interval: 'year' }, { amountUsd: 100, interval: 'week' }]) {
      expect(await offerEnterprise(stripe, 'org1', body)).toMatchObject({ ok: false, status: 400 });
    }
    state.org = { name: 'x', deletedAt: new Date() };
    expect(await offerEnterprise(stripe, 'org1', { amountUsd: 100, interval: 'year' })).toMatchObject({ ok: false, status: 409 });
    state.org = { name: 'x', deletedAt: null };
    state.plan = { active: false };
    expect(await offerEnterprise(stripe, 'org1', { amountUsd: 100, interval: 'year' })).toMatchObject({ ok: false, status: 409 });
    expect(stripe.prices.create).not.toHaveBeenCalled();
  });

  it('never for an org a payer pays for, nor one already paying through Stripe (nobody pays twice)', async () => {
    state.account!.billedByOrgId = 'p1';
    state.payer = true;
    expect(await offerEnterprise(stripe, 'org1', { amountUsd: 100, interval: 'year' })).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('pays for this one') });
    state.payer = false;
    Object.assign(state.account!, { billedByOrgId: null, stripeSubscriptionId: 'sub_1', status: 'ACTIVE' });
    expect(await offerEnterprise(stripe, 'org1', { amountUsd: 100, interval: 'year' })).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('already pays') });
    expect(stripe.prices.create).not.toHaveBeenCalled();
  });

  it('checks again under the lock, through the transaction, and archives the price it made when refused', async () => {
    const read = db.billingAccount.findUniqueOrThrow;
    read.mockImplementationOnce(async () => ({ ...state.account, stripeSubscriptionId: 'sub_9', status: 'ACTIVE' }));
    expect(await offerEnterprise(stripe, 'org1', { amountUsd: 100, interval: 'year' })).toMatchObject({ ok: false, status: 409 });
    expect(stripe.prices.update).toHaveBeenCalledWith('price_new', { active: false });
    expect(state.account!.enterprisePriceId).toBeNull();
    // The payer check inside the lock reads through the transaction, never a second connection.
    state.account!.billedByOrgId = 'p1';
    validPayer.mockImplementation(async (_o, _p, d) => {
      if (inTx && d !== db) throw new Error('read outside the transaction');
      return false;
    });
    expect(await offerEnterprise(stripe, 'org1', { amountUsd: 100, interval: 'year' })).toMatchObject({ ok: true });
  });

  it('refuses when the account changed between the read and the lock', async () => {
    db.billingAccount.findUniqueOrThrow.mockImplementationOnce(async () => ({ ...state.account, updatedAt: new Date(UPDATED.getTime() + 1) }));
    expect(await offerEnterprise(stripe, 'org1', { amountUsd: 100, interval: 'year' })).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('just changed') });
    expect(notifyOrgAdmins).not.toHaveBeenCalled();
  });
});

describe('withdrawEnterprise', () => {
  it('clears the price, archives it and closes an open checkout', async () => {
    Object.assign(state.account!, { enterprisePriceId: 'price_old', enterpriseAmountCents: 100_000, enterpriseInterval: 'month' });
    expect(await withdrawEnterprise(stripe, 'org1')).toMatchObject({ ok: true, changes: { previous: { priceId: 'price_old' } } });
    expect(state.account).toMatchObject({ enterprisePriceId: null, enterpriseAmountCents: null, enterpriseInterval: null });
    expect(stripe.prices.update).toHaveBeenCalledWith('price_old', { active: false });
    expect(expireOpenCheckout).toHaveBeenCalledWith(stripe, 'org1');
  });

  it('clears under the account lock, so a checkout either saw the price (and is expired) or sees it gone', async () => {
    Object.assign(state.account!, { enterprisePriceId: 'price_old', enterpriseAmountCents: 100_000, enterpriseInterval: 'month' });
    await withdrawEnterprise(stripe, 'org1');
    const lock = db.$executeRaw.mock.invocationCallOrder[0];
    expect((db.$executeRaw.mock.calls[0][0] as string[]).join('?')).toContain('pg_advisory_xact_lock');
    expect(lock).toBeLessThan(db.billingAccount.updateMany.mock.invocationCallOrder[0]);
    expect(db.billingAccount.updateMany.mock.invocationCallOrder[0]).toBeLessThan(expireOpenCheckout.mock.invocationCallOrder[0]);
  });

  it('404 with nothing set', async () => {
    expect(await withdrawEnterprise(stripe, 'org1')).toMatchObject({ ok: false, status: 404 });
  });
});

describe('offeredPrice', () => {
  const account = { organizationId: 'org1', enterprisePriceId: 'price_ent', enterpriseAmountCents: 50_000, enterpriseInterval: 'month' };
  const good = { id: 'price_ent', active: true, currency: 'usd', unit_amount: 50_000, recurring: { interval: 'month', interval_count: 1 }, metadata: { planKey: 'enterprise', organizationId: 'org1' } };

  it('gives the price only when it is ours, active, this org’s and as recorded', async () => {
    stripe.prices.retrieve.mockResolvedValueOnce(good);
    expect(await offeredPrice(stripe, account)).toBe(good);
    for (const bad of [{ active: false }, { unit_amount: 1 }, { metadata: { planKey: 'enterprise', organizationId: 'org2' } }, { recurring: { interval: 'month', interval_count: 3 } }]) {
      stripe.prices.retrieve.mockResolvedValueOnce({ ...good, ...bad });
      expect(await offeredPrice(stripe, account)).toBeNull();
    }
    stripe.prices.retrieve.mockRejectedValueOnce(new Error('No such price'));
    expect(await offeredPrice(stripe, account)).toBeNull();
    expect(await offeredPrice(stripe, { ...account, enterprisePriceId: null })).toBeNull();
  });
});
