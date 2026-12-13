/**
 * @jest-environment node
 *
 * BILL-11: starting a subscription and opening the portal. Only a self-serve plan, priced
 * from Stripe and checked against ours; never for an org billed through a payer or on a plan
 * our team arranged; the portal for an org that already subscribes; one customer per org,
 * saved before any session; a previous open session expired; the success page's session
 * must be this org's.
 */
type Row = Record<string, any>;

const state = {
  accounts: new Map<string, Row>(),
  plans: new Map<string, Row>(),
  payers: new Set<string>(),
  deleted: new Set<string>(),
};
const db: Record<string, any> = {
  $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  $executeRaw: jest.fn(async () => 1),
  billingPlan: { findUnique: jest.fn(async ({ where }: Row) => state.plans.get(where.key) ?? null) },
  organization: { findUnique: jest.fn(async ({ where }: Row) => ({ id: where.id, name: `Org ${where.id}`, deletedAt: state.deleted.has(where.id) ? new Date() : null })) },
  billingAccount: {
    findUnique: jest.fn(async ({ where }: Row) => state.accounts.get(where.organizationId) ?? null),
    findUniqueOrThrow: jest.fn(async ({ where }: Row) => state.accounts.get(where.organizationId)!),
    update: jest.fn(async ({ where, data }: Row) => Object.assign(state.accounts.get(where.organizationId)!, data)),
    updateMany: jest.fn(async ({ where, data }: Row) => {
      const a = state.accounts.get(where.organizationId);
      if (!a || (where.stripeCustomerId === null && a.stripeCustomerId)) return { count: 0 };
      Object.assign(a, data);
      return { count: 1 };
    }),
    upsert: jest.fn(async ({ where, create }: Row) => {
      if (!state.accounts.has(where.organizationId)) state.accounts.set(where.organizationId, { stripeCustomerId: null, checkoutSessionId: null, billedByOrgId: null, compedUntil: null, ...create });
      return state.accounts.get(where.organizationId);
    }),
  },
};

// A transaction holds the request's only connection (connection_limit=1 on Vercel): a query
// through prisma instead of tx inside one would wait forever, so it fails the test here.
let inTx = false;
function connectionGuard(client: Record<string, any>) {
  let viaTx = false;
  const tx: Record<string, any> = { $executeRaw: client.$executeRaw };
  for (const [model, methods] of Object.entries(client)) {
    if (model.startsWith('$')) continue;
    tx[model] = {};
    for (const [name, m] of Object.entries(methods as Record<string, jest.Mock>)) {
      const impl = m.getMockImplementation()!;
      m.mockImplementation((...a: unknown[]) => {
        if (inTx && !viaTx) throw new Error(`prisma.${model}.${name} used inside a transaction`);
        return impl(...a);
      });
      tx[model][name] = (...a: unknown[]) => {
        viaTx = true;
        try {
          return m(...a);
        } finally {
          viaTx = false;
        }
      };
    }
  }
  client.$transaction = jest.fn(async (fn: (t: unknown) => unknown) => {
    inTx = true;
    try {
      return await fn(tx);
    } finally {
      inTx = false;
    }
  });
}
connectionGuard(db);
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({ notifyAdmins: jest.fn() }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ writeAuditLog: jest.fn() }));
jest.mock('@/lib/billing/entitlements', () => ({
  ...jest.requireActual('@/lib/billing/entitlements'),
  billingConfig: jest.fn(async () => ({ enforce: true, defaultPlan: 'free' })),
  validPayer: jest.fn(async (org: string, payer: string) => state.payers.has(`${payer}>${org}`)),
}));

import { expireOpenCheckout, openPortal, resetCheckoutCaches, sessionSubscription, startCheckout } from '@/lib/billing/checkout';
import { resetStripeCaches } from '@/lib/billing/stripe';

// --- a fake Stripe ---
const prices = new Map<string, Row>();
const liveSubs = new Map<string, Row[]>();
const sessions = new Map<string, Row>();
let tax = 'active';
let portalReady = true;
const stripe = {
  prices: {
    list: jest.fn(async ({ lookup_keys }: Row) => ({ data: prices.has(lookup_keys[0]) ? [prices.get(lookup_keys[0])] : [] })),
    retrieve: jest.fn(async (id: string) => {
      if (!prices.has(id)) throw new Error('No such price');
      return prices.get(id);
    }),
  },
  tax: { settings: { retrieve: jest.fn(async () => ({ status: tax })) } },
  customers: { create: jest.fn(async (_p: Row, _o: Row) => ({ id: 'cus_new' })), update: jest.fn(async (id: string) => ({ id })) },
  subscriptions: {
    list: jest.fn(({ customer }: Row) => ({
      async *[Symbol.asyncIterator]() {
        yield* liveSubs.get(customer) ?? [];
      },
    })),
  },
  checkout: {
    sessions: {
      create: jest.fn(async (p: Row) => {
        const s = { id: `cs_${sessions.size + 1}`, url: `https://checkout.stripe.test/${sessions.size + 1}`, status: 'open', ...p };
        sessions.set(s.id, s);
        return s;
      }),
      retrieve: jest.fn(async (id: string) => {
        if (!sessions.has(id)) throw new Error('No such checkout session');
        return sessions.get(id);
      }),
      expire: jest.fn(async (id: string) => Object.assign(sessions.get(id)!, { status: 'expired' })),
    },
  },
  billingPortal: {
    configurations: {
      list: jest.fn(() => ({
        async *[Symbol.asyncIterator]() {
          if (portalReady) yield { id: 'bpc_ours', metadata: { app: 'campaignsites' } };
        },
      })),
    },
    sessions: { create: jest.fn(async (p: Row) => ({ url: `https://portal.stripe.test/${p.customer}` })) },
  },
} as any;

const owner = { userId: 'u1', email: 'owner@example.com' };
const UPDATED = new Date('2026-12-01T00:00:00Z');
const plan = (key: string, over: Row = {}) => ({ key, active: true, selfServe: true, priceUsdMonthly: 99, ...over });
const price = (planKey: string, amount: number, over: Row = {}) => ({
  id: `price_${planKey}`, unit_amount: amount, currency: 'usd', recurring: { interval: 'month', interval_count: 1 }, metadata: { planKey }, lookup_key: `campaignsites_plan_${planKey}_monthly`, ...over,
});
/** Starter's monthly price as a live subscription item carries it. */
const starterItem = { id: 'price_starter', unit_amount: 9900, lookup_key: 'campaignsites_plan_starter_monthly', recurring: { interval: 'month', interval_count: 1 } };

beforeEach(() => {
  state.accounts = new Map([['org1', { organizationId: 'org1', updatedAt: UPDATED, planKey: 'free', status: 'NONE', compReason: null, compedUntil: null, billedByOrgId: null, stripeCustomerId: null, checkoutSessionId: null }]]);
  state.plans = new Map([
    ['starter', plan('starter')],
    ['growth', plan('growth', { priceUsdMonthly: 299 })],
    ['enterprise', plan('enterprise', { selfServe: false, priceUsdMonthly: null })],
    ['old', plan('old', { active: false })],
    ['free', plan('free', { selfServe: false, priceUsdMonthly: 0 })],
  ]);
  state.payers = new Set();
  prices.clear();
  prices.set('campaignsites_plan_starter_monthly', price('starter', 9900));
  prices.set('campaignsites_plan_growth_monthly', price('growth', 29900));
  liveSubs.clear();
  sessions.clear();
  tax = 'active';
  portalReady = true;
  state.deleted = new Set();
  resetCheckoutCaches();
  resetStripeCaches();
  jest.clearAllMocks();
});

describe('startCheckout', () => {
  it('starts a checkout for a self-serve plan, making and saving the org’s customer first', async () => {
    const r = await startCheckout(stripe, 'org1', 'starter', owner);
    expect(r).toEqual({ ok: true, kind: 'checkout', url: 'https://checkout.stripe.test/1' });
    // The keyed create is the same for every owner; the email follows from whoever made it.
    expect(stripe.customers.create).toHaveBeenCalledWith(
      { name: 'Org org1', metadata: { organizationId: 'org1', app: 'campaignsites' } },
      { idempotencyKey: `campaignsites-customer-org1-${UPDATED.getTime()}` },
    );
    expect(stripe.customers.update).toHaveBeenCalledWith('cus_new', { email: 'owner@example.com' });
    expect(stripe.checkout.sessions.create.mock.calls[0][0].expires_at).toBeGreaterThan(Date.now() / 1000 + 50 * 60);
    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'subscription',
      customer: 'cus_new',
      line_items: [{ price: 'price_starter', quantity: 1 }],
      client_reference_id: 'org1',
      metadata: { organizationId: 'org1', planKey: 'starter' },
      subscription_data: { metadata: { organizationId: 'org1' } },
      billing_address_collection: 'required',
      automatic_tax: { enabled: true },
      success_url: 'http://localhost:3000/tenant/org1/settings/billing?checkout=done&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: 'http://localhost:3000/tenant/org1/settings/billing?checkout=cancelled',
    }));
    expect(state.accounts.get('org1')).toMatchObject({ stripeCustomerId: 'cus_new', checkoutSessionId: 'cs_1' });
  });

  it('keeps the customer when the session cannot be made, and reuses it next time', async () => {
    stripe.checkout.sessions.create.mockRejectedValueOnce(new Error('Stripe is down'));
    await expect(startCheckout(stripe, 'org1', 'starter', owner)).rejects.toThrow('Stripe is down');
    expect(state.accounts.get('org1')!.stripeCustomerId).toBe('cus_new');
    await startCheckout(stripe, 'org1', 'starter', owner);
    expect(stripe.customers.create).toHaveBeenCalledTimes(1);
  });

  it('collects no tax until Stripe Tax is set up', async () => {
    tax = 'pending';
    await startCheckout(stripe, 'org1', 'growth', owner);
    expect(stripe.checkout.sessions.create.mock.calls[0][0].automatic_tax).toBeUndefined();
  });

  it.each([
    ['a plan that is not self-serve', 'enterprise'],
    ['a retired plan', 'old'],
    ['an unknown plan', 'platinum'],
    ['Free (B14: never bought)', 'free'],
    ['Legacy (removed in Phase 7)', 'legacy'],
    ['no plan', undefined],
    ['a price id instead of a plan', { price: 'price_starter' }],
  ])('refuses %s', async (_what, key) => {
    expect(await startCheckout(stripe, 'org1', key, owner)).toMatchObject({ ok: false, status: 400 });
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('refuses an organization that was deleted', async () => {
    state.deleted.add('org1');
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: false, status: 404 });
  });

  it('starts a new checkout over a first payment that never went through', async () => {
    state.accounts.get('org1')!.stripeCustomerId = 'cus_1';
    liveSubs.set('cus_1', [{ id: 'sub_x', status: 'incomplete' }]);
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: true, kind: 'checkout' });
  });

  it('refuses the portal when our portal configuration is missing, rather than Stripe’s default', async () => {
    state.accounts.get('org1')!.stripeCustomerId = 'cus_1';
    liveSubs.set('cus_1', [{ id: 'sub_1', status: 'active' }]);
    portalReady = false;
    expect(await startCheckout(stripe, 'org1', 'growth', owner)).toMatchObject({ ok: false, status: 503 });
    expect(stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });

  it('refuses when Stripe’s price no longer matches the plan', async () => {
    prices.set('campaignsites_plan_starter_monthly', price('starter', 9900, { currency: 'eur' }));
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: false, status: 503 });
    prices.set('campaignsites_plan_starter_monthly', price('starter', 9900, { recurring: { interval: 'month', interval_count: 3 } }));
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: false, status: 503 });
    prices.set('campaignsites_plan_starter_monthly', price('starter', 4900));
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: false, status: 503 });
    prices.delete('campaignsites_plan_starter_monthly');
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: false, status: 503 });
    prices.set('campaignsites_plan_starter_monthly', price('starter', 9900, { metadata: { planKey: 'growth' } }));
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: false, status: 503 });
    expect(stripe.customers.create).not.toHaveBeenCalled();
  });

  it('refuses an org billed through the org above it (B6)', async () => {
    state.accounts.get('org1')!.billedByOrgId = 'party';
    state.payers.add('party>org1');
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: false, status: 409 });
  });

  it('stops when an admin links the org to a payer while it waits for the lock', async () => {
    db.$executeRaw.mockImplementationOnce(async () => {
      state.accounts.set('org1', { ...state.accounts.get('org1')!, billedByOrgId: 'party' });
      return 1;
    });
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: false, status: 409 });
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('lets an org whose payer link no longer holds buy its own plan', async () => {
    state.accounts.get('org1')!.billedByOrgId = 'party';
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: true, kind: 'checkout' });
  });

  it('refuses a plan our team arranged, but not Free or an expired comp', async () => {
    Object.assign(state.accounts.get('org1')!, { planKey: 'starter', status: 'COMPED', compReason: 'SALES_CONTRACT', compedUntil: null });
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: false, status: 409 });
    state.accounts.get('org1')!.compedUntil = new Date(Date.now() - 1000);
    expect(await startCheckout(stripe, 'org1', 'starter', owner)).toMatchObject({ ok: true });
  });

  it('sends an org that already subscribes to the portal instead', async () => {
    state.accounts.get('org1')!.stripeCustomerId = 'cus_1';
    liveSubs.set('cus_1', [{ id: 'sub_old', status: 'canceled' }, { id: 'sub_1', status: 'past_due' }]);
    expect(await startCheckout(stripe, 'org1', 'growth', owner)).toEqual({ ok: true, kind: 'portal', url: 'https://portal.stripe.test/cus_1' });
    expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith(expect.objectContaining({ customer: 'cus_1', configuration: 'bpc_ours' }));
    // Past due: no switch straight to another plan, only the portal's home page.
    expect(stripe.billingPortal.sessions.create.mock.calls[0][0].flow_data).toBeUndefined();
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('opens the portal on the switch itself for a paid subscription moving up a plan (BILL-13)', async () => {
    state.accounts.get('org1')!.stripeCustomerId = 'cus_1';
    const growth = (await stripe.prices.list({ lookup_keys: ['campaignsites_plan_growth_monthly'] })).data[0];
    liveSubs.set('cus_1', [{ id: 'sub_1', status: 'active', items: { data: [{ id: 'si_1', price: starterItem }] } }]);
    await startCheckout(stripe, 'org1', 'growth', owner);
    expect(stripe.billingPortal.sessions.create.mock.calls[0][0].flow_data).toEqual({
      type: 'subscription_update_confirm',
      subscription_update_confirm: { subscription: 'sub_1', items: [{ id: 'si_1', price: growth.id, quantity: 1 }] },
      after_completion: { type: 'redirect', redirect: { return_url: expect.stringMatching(/\/tenant\/org1\/settings\/billing\?checkout=switched$/) } },
    });
  });

  it('no switch for the plan already paid for, a subscription of several items, or a downgrade (B5: that waits for the period end)', async () => {
    state.accounts.get('org1')!.stripeCustomerId = 'cus_1';
    const growth = (await stripe.prices.list({ lookup_keys: ['campaignsites_plan_growth_monthly'] })).data[0];
    liveSubs.set('cus_1', [{ id: 'sub_1', status: 'active', items: { data: [{ id: 'si_1', price: { id: growth.id, unit_amount: 29900 } }] } }]);
    await startCheckout(stripe, 'org1', 'growth', owner);
    liveSubs.set('cus_1', [{ id: 'sub_1', status: 'active', items: { data: [{ id: 'si_1', price: starterItem }, { id: 'si_2', price: { id: 'price_x', unit_amount: 100 } }] } }]);
    await startCheckout(stripe, 'org1', 'growth', owner);
    liveSubs.set('cus_1', [{ id: 'sub_1', status: 'active', items: { data: [{ id: 'si_1', price: { id: growth.id, unit_amount: 29900 } }] } }]);
    await startCheckout(stripe, 'org1', 'starter', owner);
    expect(stripe.billingPortal.sessions.create).toHaveBeenCalledTimes(3);
    for (const [p] of stripe.billingPortal.sessions.create.mock.calls) expect(p.flow_data).toBeUndefined();
  });

  it('no immediate switch from a negotiated or yearly price: those go to the portal’s home page', async () => {
    state.accounts.get('org1')!.stripeCustomerId = 'cus_1';
    // An Enterprise price below Growth's, and a yearly price: amounts are not compared.
    for (const p of [
      { id: 'price_ent_org1', unit_amount: 5000, lookup_key: null, recurring: { interval: 'month', interval_count: 1 } },
      { ...starterItem, recurring: { interval: 'year', interval_count: 1 } },
    ]) {
      liveSubs.set('cus_1', [{ id: 'sub_1', status: 'active', items: { data: [{ id: 'si_1', price: p }] } }]);
      await startCheckout(stripe, 'org1', 'growth', owner);
    }
    expect(stripe.billingPortal.sessions.create).toHaveBeenCalledTimes(2);
    for (const [p] of stripe.billingPortal.sessions.create.mock.calls) expect(p.flow_data).toBeUndefined();
  });

  it('falls back to the portal’s home page when Stripe will not open the switch', async () => {
    state.accounts.get('org1')!.stripeCustomerId = 'cus_1';
    liveSubs.set('cus_1', [{ id: 'sub_1', status: 'active', items: { data: [{ id: 'si_1', price: starterItem }] } }]);
    stripe.billingPortal.sessions.create.mockRejectedValueOnce(new Error('pending update'));
    expect(await startCheckout(stripe, 'org1', 'growth', owner)).toEqual({ ok: true, kind: 'portal', url: 'https://portal.stripe.test/cus_1' });
    expect(stripe.billingPortal.sessions.create).toHaveBeenCalledTimes(2);
    expect(stripe.billingPortal.sessions.create.mock.calls[1][0].flow_data).toBeUndefined();
  });

  it('expires the org’s previous open session before starting another', async () => {
    await startCheckout(stripe, 'org1', 'starter', owner);
    await startCheckout(stripe, 'org1', 'growth', owner);
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_1');
    expect(state.accounts.get('org1')!.checkoutSessionId).toBe('cs_2');
  });

  it('sends a second owner to the portal when the first one just paid', async () => {
    await startCheckout(stripe, 'org1', 'starter', owner);
    sessions.get('cs_1')!.status = 'complete';
    expect(await startCheckout(stripe, 'org1', 'growth', { userId: 'u2', email: null })).toMatchObject({ ok: true, kind: 'portal' });
    expect(stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
  });

  it('sends to the portal when the previous session completes while it is being expired', async () => {
    await startCheckout(stripe, 'org1', 'starter', owner);
    stripe.checkout.sessions.expire.mockImplementationOnce(async (id: string) => {
      sessions.get(id)!.status = 'complete';
      throw new Error('This Checkout Session is already complete');
    });
    expect(await startCheckout(stripe, 'org1', 'growth', owner)).toMatchObject({ ok: true, kind: 'portal' });
  });
});

describe('Enterprise at the price our team set (BILL-18)', () => {
  const ent = (over: Row = {}) => ({
    id: 'price_ent_org1', active: true, unit_amount: 1_200_000, currency: 'usd', recurring: { interval: 'year', interval_count: 1 },
    metadata: { planKey: 'enterprise', organizationId: 'org1' }, ...over,
  });
  const offer = (over: Row = {}) => Object.assign(state.accounts.get('org1')!, { enterprisePriceId: 'price_ent_org1', enterpriseAmountCents: 1_200_000, enterpriseInterval: 'year', ...over });

  it('charges the org’s own price, through Checkout, even on a plan our team arranged', async () => {
    prices.set('price_ent_org1', ent());
    offer({ status: 'COMPED', compReason: 'SALES_CONTRACT', compedUntil: null });
    expect(await startCheckout(stripe, 'org1', 'enterprise', owner)).toMatchObject({ ok: true, kind: 'checkout' });
    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      line_items: [{ price: 'price_ent_org1', quantity: 1 }],
      metadata: { organizationId: 'org1', planKey: 'enterprise' },
    }));
    expect(stripe.prices.list).not.toHaveBeenCalled();
  });

  it('refuses Enterprise with no price set, and a price that is not this org’s or not what was set', async () => {
    expect(await startCheckout(stripe, 'org1', 'enterprise', owner)).toMatchObject({ ok: false, status: 400 });
    offer();
    for (const wrong of [
      ent({ metadata: { planKey: 'enterprise', organizationId: 'org2' } }),
      ent({ unit_amount: 100 }),
      ent({ recurring: { interval: 'month', interval_count: 1 } }),
      ent({ active: false }),
      ent({ metadata: { organizationId: 'org1' } }),
    ]) {
      prices.set('price_ent_org1', wrong);
      expect(await startCheckout(stripe, 'org1', 'enterprise', owner)).toMatchObject({ ok: false, status: 409 });
    }
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('stops when the price is changed or withdrawn while it waits for the lock', async () => {
    prices.set('price_ent_org1', ent());
    offer();
    const read = db.billingAccount.findUniqueOrThrow.getMockImplementation()!;
    let reads = 0;
    db.billingAccount.findUniqueOrThrow.mockImplementation(async (q: Row) => {
      const a = await read(q);
      // The read under the lock sees another admin's change.
      return ++reads >= 3 ? { ...a, enterprisePriceId: 'price_newer' } : a;
    });
    expect(await startCheckout(stripe, 'org1', 'enterprise', owner)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('just changed') });
    db.billingAccount.findUniqueOrThrow.mockImplementation(read);
  });

  it('an org already paying through Stripe moves to Enterprise with our team, not through the portal', async () => {
    prices.set('price_ent_org1', ent());
    offer({ stripeCustomerId: 'cus_1' });
    liveSubs.set('cus_1', [{ id: 'sub_1', status: 'active', items: { data: [{ id: 'si_1', price: starterItem }] } }]);
    expect(await startCheckout(stripe, 'org1', 'enterprise', owner)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('with our team') });
    expect(stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('never for an org a payer pays for', async () => {
    prices.set('price_ent_org1', ent());
    offer({ billedByOrgId: 'p1' });
    state.payers.add('p1>org1');
    expect(await startCheckout(stripe, 'org1', 'enterprise', owner)).toMatchObject({ ok: false, status: 409 });
  });
});

describe('openPortal', () => {
  it('opens the portal for the org’s customer', async () => {
    state.accounts.get('org1')!.stripeCustomerId = 'cus_1';
    expect(await openPortal(stripe, 'org1')).toEqual({ ok: true, kind: 'portal', url: 'https://portal.stripe.test/cus_1' });
  });

  it('refuses an org with no customer, and one billed through a payer', async () => {
    expect(await openPortal(stripe, 'org1')).toMatchObject({ ok: false, status: 409 });
    Object.assign(state.accounts.get('org1')!, { stripeCustomerId: 'cus_1', billedByOrgId: 'party' });
    state.payers.add('party>org1');
    expect(await openPortal(stripe, 'org1')).toMatchObject({ ok: false, status: 409 });
  });

  it('lets an org billed through a payer cancel a subscription of its own', async () => {
    Object.assign(state.accounts.get('org1')!, { stripeCustomerId: 'cus_1', billedByOrgId: 'party' });
    state.payers.add('party>org1');
    liveSubs.set('cus_1', [{ id: 'sub_1', status: 'active' }]);
    expect(await openPortal(stripe, 'org1')).toMatchObject({ ok: true, kind: 'portal' });
  });
});

describe('expireOpenCheckout (after a comp or a payer link)', () => {
  it('closes an open session and forgets it', async () => {
    await startCheckout(stripe, 'org1', 'starter', owner);
    await expireOpenCheckout(stripe, 'org1');
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_1');
    expect(state.accounts.get('org1')!.checkoutSessionId).toBeNull();
  });

  it('does nothing without a session, and never throws', async () => {
    await expireOpenCheckout(stripe, 'org1');
    state.accounts.get('org1')!.checkoutSessionId = 'cs_gone';
    await expect(expireOpenCheckout(stripe, 'org1')).resolves.toBeUndefined();
    expect(stripe.checkout.sessions.expire).not.toHaveBeenCalled();
  });
});

describe('sessionSubscription (the success page)', () => {
  beforeEach(() => {
    state.accounts.get('org1')!.stripeCustomerId = 'cus_1';
    sessions.set('cs_ok', { id: 'cs_ok', status: 'complete', customer: 'cus_1', subscription: 'sub_1', metadata: { organizationId: 'org1' } });
  });

  it('gives the subscription of this org’s completed session', async () => {
    expect(await sessionSubscription(stripe, 'org1', 'cs_ok')).toEqual({ ok: true, subscriptionId: 'sub_1' });
  });

  it('gives nothing yet for a session still open', async () => {
    sessions.get('cs_ok')!.status = 'open';
    expect(await sessionSubscription(stripe, 'org1', 'cs_ok')).toEqual({ ok: true, subscriptionId: null });
  });

  it('refuses another org’s session, another customer’s, and nonsense', async () => {
    sessions.get('cs_ok')!.metadata = { organizationId: 'org2' };
    expect(await sessionSubscription(stripe, 'org1', 'cs_ok')).toMatchObject({ ok: false, status: 404 });
    sessions.set('cs_other', { id: 'cs_other', status: 'complete', customer: 'cus_2', subscription: 'sub_2', metadata: { organizationId: 'org1' } });
    expect(await sessionSubscription(stripe, 'org1', 'cs_other')).toEqual({ ok: false, status: 404, error: 'That payment wasn’t for this organization. Its current plan is shown below.' });
    expect(await sessionSubscription(stripe, 'org1', 'cs_missing')).toMatchObject({ ok: false, status: 404 });
    expect(await sessionSubscription(stripe, 'org1', '../cs_ok')).toMatchObject({ ok: false, status: 400 });
    expect(await sessionSubscription(stripe, 'org1', 42)).toMatchObject({ ok: false, status: 400 });
  });
});
