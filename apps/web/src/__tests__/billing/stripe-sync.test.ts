/**
 * @jest-environment node
 *
 * BILL-12: Stripe events applied to billing accounts. The subscription is always re-read
 * from Stripe; duplicates, out-of-order events, a late event for an old subscription, a
 * second live subscription, a price we do not sell, metadata naming another org, a
 * customer that is not ours, customer.deleted and the grace rules.
 */
import { Prisma } from '@prisma/client';

type Row = Record<string, any>;
const NOW = new Date('2026-12-10T12:00:00Z');
const T = (s: number) => Math.floor(NOW.getTime() / 1000) + s;
const DAY = 86_400_000;

const state = {
  accounts: new Map<string, Row>(),
  events: new Map<string, Row>(),
  orgs: new Map<string, Row>(),
  plans: new Set(['free', 'starter', 'growth', 'enterprise']),
  payers: new Set<string>(),
};
const byCustomer = (id: string) => [...state.accounts.values()].find((a) => a.stripeCustomerId === id) ?? null;
const findAccount = (where: Row) => (where.organizationId ? (state.accounts.get(where.organizationId) ?? null) : byCustomer(where.stripeCustomerId));

const db: Record<string, any> = {
  $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  $executeRaw: jest.fn(async () => 1),
  billingEvent: {
    create: jest.fn(async ({ data }: Row) => {
      if (state.events.has(data.eventId)) throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
      state.events.set(data.eventId, data);
      return data;
    }),
    findUnique: jest.fn(async ({ where }: Row) => state.events.get(where.eventId) ?? null),
  },
  billingPlan: { findUnique: jest.fn(async ({ where }: Row) => (state.plans.has(where.key) ? { key: where.key } : null)) },
  organization: { findUnique: jest.fn(async ({ where }: Row) => state.orgs.get(where.id) ?? null) },
  billingAccount: {
    findUnique: jest.fn(async ({ where, select }: Row) => {
      const a = findAccount(where);
      if (a && select?.organization) return { organization: state.orgs.get(a.organizationId) };
      return a;
    }),
    findUniqueOrThrow: jest.fn(async ({ where }: Row) => {
      const a = findAccount(where);
      if (!a) throw new Error('not found');
      return a;
    }),
    update: jest.fn(async ({ where, data }: Row) => Object.assign(state.accounts.get(where.organizationId)!, data)),
    updateMany: jest.fn(async ({ where, data }: Row) => {
      const a = state.accounts.get(where.organizationId);
      if (!a || (where.stripeCustomerId === null && a.stripeCustomerId)) return { count: 0 };
      Object.assign(a, data);
      return { count: 1 };
    }),
    upsert: jest.fn(async ({ where, create }: Row) => {
      if (!state.accounts.has(where.organizationId)) state.accounts.set(where.organizationId, account(where.organizationId, create));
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
const notifyAdmins = jest.fn(async (_n: Row) => undefined);
jest.mock('@/lib/notifications', () => ({ notifyAdmins: (n: Row) => notifyAdmins(n) }));
const writeAuditLog = jest.fn(async (_p: Row) => undefined);
jest.mock('@/app/api/tenant/auth-utils', () => ({ writeAuditLog: (p: Row) => writeAuditLog(p) }));
const sendPlanNotices = jest.fn(async (_a: Row, _now: Date) => 1);
jest.mock('@/lib/billing/notices', () => ({ sendPlanNotices: (a: Row, now: Date) => sendPlanNotices(a, now) }));
jest.mock('@/lib/billing/entitlements', () => ({
  ...jest.requireActual('@/lib/billing/entitlements'),
  billingConfig: jest.fn(async () => ({ enforce: true, defaultPlan: 'free' })),
  validPayer: jest.fn(async (org: string, payer: string) => state.payers.has(`${payer}>${org}`)),
}));

import { handleStripeEvent, syncSubscription, GRACE_DAYS } from '@/lib/billing/stripe-sync';

function account(organizationId: string, over: Row = {}): Row {
  return {
    organizationId, planKey: 'free', status: 'NONE', compReason: null, compedUntil: null, billedByOrgId: null,
    stripeCustomerId: null, stripeSubscriptionId: null, checkoutSessionId: null, currentPeriodEnd: null,
    cancelAtPeriodEnd: false, pendingPlanKey: null, graceEndsAt: null, stripeSyncedAt: null, ...over,
  };
}

// --- a fake Stripe: subscriptions and customers, re-read on every sync ---
const subs = new Map<string, Row>();
const customers = new Map<string, Row>();
const stripe = {
  subscriptions: {
    retrieve: jest.fn(async (id: string) => {
      if (!subs.has(id)) throw Object.assign(new Error('No such subscription'), { code: 'resource_missing' });
      return structuredClone(subs.get(id));
    }),
  },
  charges: { retrieve: jest.fn(async (id: string) => ({ id, object: 'charge', customer: 'cus_1' })) },
  customers: { retrieve: jest.fn(async (id: string) => customers.get(id) ?? { id, deleted: true }) },
} as any;

function sub(
  id: string,
  over: { customer?: string; status?: string; planKey?: string; items?: number; cancel?: boolean; metadata?: Row; nextPlan?: string; price?: Row; priceOrg?: string } = {},
) {
  const periodEnd = T(30 * 86_400);
  const metadata: Row = { planKey: over.planKey ?? 'starter', ...(over.priceOrg ? { organizationId: over.priceOrg } : {}) };
  const item = { price: { id: `price_${id}`, unit_amount: 9900, recurring: { interval: 'month', interval_count: 1 }, ...over.price, metadata }, quantity: 1, current_period_end: periodEnd };
  const s = {
    id,
    customer: over.customer ?? 'cus_1',
    status: over.status ?? 'active',
    cancel_at_period_end: !!over.cancel,
    cancel_at: null,
    metadata: over.metadata ?? { organizationId: 'org1' },
    items: { data: Array.from({ length: over.items ?? 1 }, () => item) },
    schedule: over.nextPlan
      ? { phases: [{ start_date: T(0), items: [{ price: item.price }] }, { start_date: periodEnd, items: [{ price: { metadata: { planKey: over.nextPlan } } }] }] }
      : null,
  };
  subs.set(id, s);
  return s;
}

let n = 0;
const event = (type: string, object: Row, created = T(0), livemode = false) => ({ id: `evt_${++n}`, type, created, livemode, data: { object } }) as any;
const subEvent = (type: string, id: string, created?: number) => event(type, { id }, created);
const handle = (e: unknown) => handleStripeEvent(stripe, e as any, NOW);

beforeEach(() => {
  state.accounts = new Map([['org1', account('org1', { stripeCustomerId: 'cus_1', checkoutSessionId: 'cs_1' })], ['org2', account('org2')]]);
  state.events = new Map();
  state.orgs = new Map([['org1', { id: 'org1', name: 'Smith for Senate', deletedAt: null }], ['org2', { id: 'org2', name: 'Jones for Mayor', deletedAt: null }]]);
  state.payers = new Set();
  subs.clear();
  customers.clear();
  jest.clearAllMocks();
});

describe('applying a subscription', () => {
  it('applies the plan a completed checkout bought, ending any arranged plan', async () => {
    Object.assign(state.accounts.get('org1')!, { planKey: 'starter', status: 'COMPED', compReason: 'INTERNAL_TEST' });
    sub('sub_1');
    expect(await handle(event('checkout.session.completed', { mode: 'subscription', subscription: 'sub_1', customer: 'cus_1' }))).toBe('applied');
    expect(state.accounts.get('org1')).toMatchObject({
      planKey: 'starter', status: 'ACTIVE', stripeSubscriptionId: 'sub_1', compReason: null, compedUntil: null, checkoutSessionId: null,
      currentPeriodEnd: new Date(T(30 * 86_400) * 1000), cancelAtPeriodEnd: false, pendingPlanKey: null, graceEndsAt: null, stripeSyncedAt: NOW,
    });
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'org1', actorUserId: 'stripe', action: 'billing.subscription' }));
  });

  it('applies an event once, however often Stripe delivers it', async () => {
    sub('sub_1');
    const e = subEvent('customer.subscription.created', 'sub_1');
    expect(await handle(e)).toBe('applied');
    expect(await handle(e)).toBe('duplicate');
    expect(db.billingAccount.update).toHaveBeenCalledTimes(1);
  });

  it('treats a delivery that races another as a duplicate', async () => {
    sub('sub_1');
    const e = subEvent('customer.subscription.updated', 'sub_1');
    db.billingEvent.findUnique.mockResolvedValueOnce(null); // both deliveries pass the early check
    state.events.set(e.id, { eventId: e.id });
    expect(await handle(e)).toBe('duplicate');
    expect(db.billingAccount.update).not.toHaveBeenCalled();
  });

  it('ignores an event older than the newest one applied', async () => {
    sub('sub_1');
    expect(await handle(subEvent('customer.subscription.created', 'sub_1', T(50)))).toBe('applied');
    sub('sub_1', { status: 'past_due' });
    expect(await handle(subEvent('customer.subscription.updated', 'sub_1', T(200)))).toBe('applied');
    sub('sub_1', { status: 'active' });
    expect(await handle(subEvent('customer.subscription.updated', 'sub_1', T(100)))).toBe('stale');
    expect(state.accounts.get('org1')).toMatchObject({ status: 'PAST_DUE', stripeSyncedAt: new Date(T(200) * 1000) });
  });

  it('lets the success page apply a subscription before the webhook, without moving the event clock', async () => {
    sub('sub_1');
    expect(await syncSubscription(stripe, 'sub_1', { now: NOW })).toBe('applied');
    expect(state.accounts.get('org1')).toMatchObject({ planKey: 'starter', status: 'ACTIVE', stripeSyncedAt: null });
    expect(await handle(subEvent('customer.subscription.created', 'sub_1', T(-5)))).toBe('applied');
    expect(state.accounts.get('org1')!.stripeSyncedAt).toEqual(new Date(T(-5) * 1000));
  });

  it('records a scheduled downgrade and a cancellation at the period end', async () => {
    sub('sub_1', { planKey: 'growth', nextPlan: 'starter', cancel: true });
    await handle(subEvent('customer.subscription.updated', 'sub_1'));
    expect(state.accounts.get('org1')).toMatchObject({ planKey: 'growth', pendingPlanKey: 'starter', cancelAtPeriodEnd: true });
  });

  it('applies the subscription an invoice belongs to', async () => {
    state.accounts.get('org1')!.stripeSubscriptionId = 'sub_1';
    sub('sub_1', { status: 'past_due' });
    const invoice = { id: 'in_1', customer: 'cus_1', parent: { subscription_details: { subscription: 'sub_1' } } };
    expect(await handle(event('invoice.payment_failed', invoice))).toBe('applied');
    expect(state.accounts.get('org1')!.status).toBe('PAST_DUE');
  });
});

describe('one current subscription per org', () => {
  beforeEach(() => {
    Object.assign(state.accounts.get('org1')!, { stripeSubscriptionId: 'sub_2', planKey: 'growth', status: 'ACTIVE', compReason: null });
    sub('sub_2', { planKey: 'growth' });
  });

  it('takes a new subscription when the current one has ended in Stripe, even before its deleted event', async () => {
    subs.get('sub_2')!.status = 'canceled';
    sub('sub_3', { planKey: 'starter' });
    expect(await handle(subEvent('customer.subscription.created', 'sub_3'))).toBe('applied');
    expect(state.accounts.get('org1')).toMatchObject({ stripeSubscriptionId: 'sub_3', planKey: 'starter', status: 'ACTIVE' });
    expect(await handle(subEvent('customer.subscription.deleted', 'sub_2', T(5)))).toBe('old_subscription');
    expect(state.accounts.get('org1')!.stripeSubscriptionId).toBe('sub_3');
  });

  it('takes a new subscription when Stripe no longer has the current one', async () => {
    subs.delete('sub_2');
    sub('sub_3');
    expect(await handle(subEvent('customer.subscription.created', 'sub_3'))).toBe('applied');
  });

  it('never lets a late event for an old subscription touch the new one', async () => {
    sub('sub_1', { status: 'canceled' });
    expect(await handle(subEvent('customer.subscription.deleted', 'sub_1', T(500)))).toBe('old_subscription');
    expect(state.accounts.get('org1')).toMatchObject({ stripeSubscriptionId: 'sub_2', planKey: 'growth', status: 'ACTIVE' });
    expect(state.events.size).toBe(1);
  });

  it('refuses a second live subscription and tells the admins to refund it', async () => {
    sub('sub_3', { planKey: 'starter' });
    expect(await handle(subEvent('customer.subscription.created', 'sub_3'))).toBe('second_live');
    expect(state.accounts.get('org1')).toMatchObject({ stripeSubscriptionId: 'sub_2', planKey: 'growth' });
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ type: 'BILLING_ALERT', title: 'A second Stripe subscription for one organization' }));
  });

  it('takes a new subscription once the current one has ended', async () => {
    state.accounts.get('org1')!.status = 'CANCELED';
    sub('sub_3', { planKey: 'starter' });
    expect(await handle(subEvent('customer.subscription.created', 'sub_3'))).toBe('applied');
    expect(state.accounts.get('org1')).toMatchObject({ stripeSubscriptionId: 'sub_3', planKey: 'starter', status: 'ACTIVE' });
  });

  it('applies the end of the current subscription', async () => {
    sub('sub_2', { planKey: 'growth', status: 'canceled' });
    expect(await handle(subEvent('customer.subscription.deleted', 'sub_2'))).toBe('applied');
    expect(state.accounts.get('org1')).toMatchObject({ stripeSubscriptionId: 'sub_2', status: 'CANCELED', pendingPlanKey: null });
  });

  it('ignores an ended subscription when the org never had one', async () => {
    state.accounts.get('org1')!.stripeSubscriptionId = null;
    sub('sub_9', { status: 'incomplete_expired' });
    expect(await handle(subEvent('customer.subscription.deleted', 'sub_9'))).toBe('old_subscription');
  });
});

describe('what grants nothing', () => {
  it('a price we do not sell, or more than one item', async () => {
    sub('sub_1', { planKey: 'platinum' });
    expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('unknown_price');
    sub('sub_2', { items: 2 });
    expect(await handle(subEvent('customer.subscription.created', 'sub_2'))).toBe('unknown_price');
    expect(state.accounts.get('org1')).toMatchObject({ planKey: 'free', status: 'NONE', stripeSubscriptionId: null });
    expect(notifyAdmins).toHaveBeenCalledTimes(2);
  });

  it('metadata naming another org than the customer’s', async () => {
    sub('sub_1', { metadata: { organizationId: 'org2' } });
    const e = subEvent('customer.subscription.created', 'sub_1');
    expect(await handle(e)).toBe('mismatch');
    expect(state.accounts.get('org1')!.stripeSubscriptionId).toBeNull();
    expect(state.accounts.get('org2')!.stripeSubscriptionId).toBeNull();
    expect(state.events.has(e.id)).toBe(true);
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ title: 'Stripe subscription names another organization' }));
  });

  it('a customer that is not ours: recorded, so Stripe stops retrying, and nothing changes', async () => {
    customers.set('cus_x', { id: 'cus_x', metadata: {} });
    sub('sub_1', { customer: 'cus_x', metadata: {} });
    const e = subEvent('customer.subscription.created', 'sub_1');
    expect(await handle(e)).toBe('unmatched');
    expect(await handle(e)).toBe('duplicate');
    expect(db.billingAccount.update).not.toHaveBeenCalled();
  });

  it('a customer whose metadata names an org that already has another customer', async () => {
    state.accounts.get('org2')!.stripeCustomerId = 'cus_2';
    customers.set('cus_x', { id: 'cus_x', metadata: { organizationId: 'org2', app: 'campaignsites' } });
    sub('sub_1', { customer: 'cus_x', metadata: { organizationId: 'org2' } });
    expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('mismatch');
    expect(state.accounts.get('org2')).toMatchObject({ stripeCustomerId: 'cus_2', stripeSubscriptionId: null });
  });
});

describe('a first payment that never went through (B14: Free is kept)', () => {
  it('changes nothing while incomplete, nor once it expires', async () => {
    sub('sub_1', { status: 'incomplete' });
    expect(await handle(subEvent('customer.subscription.created', 'sub_1', T(1)))).toBe('not_paid_yet');
    sub('sub_1', { status: 'incomplete_expired' });
    expect(await handle(subEvent('customer.subscription.deleted', 'sub_1', T(2)))).toBe('old_subscription');
    expect(state.accounts.get('org1')).toMatchObject({ planKey: 'free', status: 'NONE', compReason: null, stripeSubscriptionId: null, checkoutSessionId: 'cs_1' });
  });

  it('takes over once the payment goes through after all', async () => {
    sub('sub_1', { status: 'incomplete' });
    await handle(subEvent('customer.subscription.created', 'sub_1', T(1)));
    sub('sub_1', { status: 'active' });
    expect(await handle(subEvent('customer.subscription.updated', 'sub_1', T(2)))).toBe('applied');
    expect(state.accounts.get('org1')).toMatchObject({ planKey: 'starter', status: 'ACTIVE', compReason: null });
  });
});

describe('admin decisions a payment must not undo silently', () => {
  it('refuses a subscription for an org billed through a payer, and alerts', async () => {
    Object.assign(state.accounts.get('org1')!, { billedByOrgId: 'party' });
    state.payers.add('party>org1');
    sub('sub_1');
    expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('billed_through');
    expect(state.accounts.get('org1')).toMatchObject({ planKey: 'free', stripeSubscriptionId: null });
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ title: 'A subscription for an organization another one pays for' }));
  });

  it('applies one whose payer link no longer holds', async () => {
    Object.assign(state.accounts.get('org1')!, { billedByOrgId: 'party' });
    sub('sub_1');
    expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('applied');
  });

  it('applies a paid subscription over an arranged comp, and tells the admins', async () => {
    Object.assign(state.accounts.get('org1')!, { planKey: 'enterprise', status: 'COMPED', compReason: 'SALES_CONTRACT' });
    sub('sub_1');
    expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('applied');
    expect(state.accounts.get('org1')).toMatchObject({ planKey: 'starter', compReason: null });
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ title: 'A paid subscription replaced a plan our team arranged' }));
  });

  it('retries when the account changed between the read and the lock', async () => {
    sub('sub_1');
    const real = db.billingAccount.findUniqueOrThrow.getMockImplementation()!;
    db.billingAccount.findUniqueOrThrow.mockImplementationOnce(async (args: Row) => ({ ...(await real(args)), stripeSubscriptionId: 'sub_other', status: 'ACTIVE' }));
    await expect(handle(subEvent('customer.subscription.created', 'sub_1'))).rejects.toThrow('retry');
    expect(state.accounts.get('org1')!.stripeSubscriptionId).toBeNull();
  });
});

it('adopts only a customer we made, for an org that is not deleted', async () => {
  customers.set('cus_x', { id: 'cus_x', metadata: { organizationId: 'org2' } });
  sub('sub_1', { customer: 'cus_x', metadata: { organizationId: 'org2' } });
  expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('unmatched');
  customers.set('cus_y', { id: 'cus_y', metadata: { organizationId: 'org2', app: 'campaignsites' } });
  state.orgs.get('org2')!.deletedAt = new Date();
  sub('sub_2', { customer: 'cus_y', metadata: { organizationId: 'org2' } });
  expect(await handle(subEvent('customer.subscription.created', 'sub_2'))).toBe('unmatched');
  expect(state.accounts.get('org2')!.stripeCustomerId).toBeNull();
});

it('adopts a customer we created but never saved, when its org has none', async () => {
  customers.set('cus_new', { id: 'cus_new', metadata: { organizationId: 'org2', app: 'campaignsites' } });
  sub('sub_1', { customer: 'cus_new', metadata: { organizationId: 'org2' } });
  expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('applied');
  expect(state.accounts.get('org2')).toMatchObject({ stripeCustomerId: 'cus_new', stripeSubscriptionId: 'sub_1', planKey: 'starter' });
});

describe('grace (B4)', () => {
  it('starts on the first overdue status, keeps its date while overdue, and ends when paid', async () => {
    state.accounts.get('org1')!.stripeSubscriptionId = 'sub_1';
    sub('sub_1', { status: 'past_due' });
    await handle(subEvent('customer.subscription.updated', 'sub_1', T(1)));
    const grace = new Date(NOW.getTime() + GRACE_DAYS * DAY);
    expect(state.accounts.get('org1')!.graceEndsAt).toEqual(grace);
    // BILL-15: the owners hear at once, with the account as it now is; only when the grace starts.
    expect(sendPlanNotices).toHaveBeenCalledTimes(1);
    expect(sendPlanNotices.mock.calls[0][0]).toMatchObject({ organizationId: 'org1', status: 'PAST_DUE', graceEndsAt: grace });

    sub('sub_1', { status: 'unpaid' });
    await handleStripeEvent(stripe, subEvent('customer.subscription.updated', 'sub_1', T(2)), new Date(NOW.getTime() + 3 * DAY));
    expect(state.accounts.get('org1')).toMatchObject({ status: 'UNPAID', graceEndsAt: grace });
    expect(sendPlanNotices).toHaveBeenCalledTimes(1);

    sub('sub_1', { status: 'active' });
    await handle(subEvent('customer.subscription.updated', 'sub_1', T(3)));
    expect(state.accounts.get('org1')).toMatchObject({ status: 'ACTIVE', graceEndsAt: null });
  });
});

describe('BILL-17, BILL-18', () => {
  it('records what the subscription costs a month: a yearly price counts a twelfth', async () => {
    sub('sub_1', { planKey: 'enterprise', price: { unit_amount: 1_200_000, recurring: { interval: 'year', interval_count: 1 } }, priceOrg: 'org1' });
    expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('applied');
    expect(state.accounts.get('org1')).toMatchObject({ planKey: 'enterprise', stripeMonthlyCents: 100_000 });
    sub('sub_1');
    await handle(subEvent('customer.subscription.updated', 'sub_1', T(60)));
    expect(state.accounts.get('org1')!.stripeMonthlyCents).toBe(9900);
  });

  it('an Enterprise price made for another organization grants nothing here', async () => {
    sub('sub_1', { planKey: 'enterprise', priceOrg: 'org2' });
    expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('unknown_price');
    expect(state.accounts.get('org1')).toMatchObject({ planKey: 'free', stripeSubscriptionId: null });
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ title: 'A Stripe subscription with a price we do not sell' }));
  });

  it('the Enterprise price our team set replaces their arranged plan without an alert', async () => {
    Object.assign(state.accounts.get('org1')!, { planKey: 'enterprise', status: 'COMPED', compReason: 'SALES_CONTRACT', enterprisePriceId: 'price_sub_1' });
    sub('sub_1', { planKey: 'enterprise', priceOrg: 'org1' });
    expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('applied');
    expect(notifyAdmins).not.toHaveBeenCalled();
  });

  it('Enterprise paid on a price our team has since changed or withdrawn is applied, and told to the admins', async () => {
    Object.assign(state.accounts.get('org1')!, { enterprisePriceId: 'price_newer' });
    sub('sub_1', { planKey: 'enterprise', priceOrg: 'org1' });
    expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('applied');
    expect(state.accounts.get('org1')).toMatchObject({ planKey: 'enterprise', stripeSubscriptionId: 'sub_1' });
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Enterprise started on a price our team no longer offers',
      body: expect.stringContaining('pays price_sub_1, not price_newer'),
    }));
    // Told when it starts, not on every update after.
    notifyAdmins.mockClear();
    await handle(subEvent('customer.subscription.updated', 'sub_1', T(60)));
    expect(notifyAdmins).not.toHaveBeenCalled();
  });

  it('a subscription made on a customer that is no organization’s is told once, when made', async () => {
    sub('sub_1', { customer: 'cus_stranger', metadata: {} });
    expect(await handle(subEvent('customer.subscription.created', 'sub_1'))).toBe('unmatched');
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ title: 'A Stripe subscription for a customer that isn’t an organization', data: { subscriptionId: 'sub_1', customerId: 'cus_stranger' } }));
    expect(await handle(subEvent('customer.subscription.updated', 'sub_1', T(60)))).toBe('unmatched');
    expect(notifyAdmins).toHaveBeenCalledTimes(1);
  });

  it('keeps a refund’s and a dispute’s amount with the event', async () => {
    const r = event('charge.refunded', { id: 'ch_1', object: 'charge', customer: 'cus_1', amount_refunded: 4900 });
    await handle(r);
    expect(state.events.get(r.id)).toMatchObject({ type: 'charge.refunded', organizationId: 'org1', amountCents: 4900 });
    const d = event('charge.dispute.created', { id: 'dp_1', object: 'dispute', charge: 'ch_9', amount: 29900 });
    await handle(d);
    expect(state.events.get(d.id)).toMatchObject({ amountCents: 29900 });
  });
});

describe('events that change nothing here', () => {
  it('alerts the admins about a refund or a dispute, naming the org', async () => {
    expect(await handle(event('charge.refunded', { id: 'ch_1', customer: 'cus_1' }))).toBe('recorded');
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ type: 'BILLING_ALERT', body: expect.stringContaining('Smith for Senate') }));
    expect(db.billingAccount.update).not.toHaveBeenCalled();
  });

  it('names the org of a disputed charge', async () => {
    expect(await handle(event('charge.dispute.created', { id: 'dp_1', object: 'dispute', charge: 'ch_9' }))).toBe('recorded');
    expect(stripe.charges.retrieve).toHaveBeenCalledWith('ch_9');
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ title: 'A payment was disputed in Stripe', body: expect.stringContaining('Smith for Senate') }));
  });

  it('records an event type we do not handle', async () => {
    const e = event('customer.updated', { id: 'cus_1' });
    expect(await handle(e)).toBe('recorded');
    expect(state.events.has(e.id)).toBe(true);
  });
});

it('customer.deleted frees the org to subscribe again and ends a live subscription', async () => {
  Object.assign(state.accounts.get('org1')!, { stripeSubscriptionId: 'sub_1', planKey: 'starter', status: 'ACTIVE', compReason: null });
  expect(await handle(event('customer.deleted', { id: 'cus_1' }))).toBe('applied');
  expect(state.accounts.get('org1')).toMatchObject({ stripeCustomerId: null, stripeSubscriptionId: null, checkoutSessionId: null, status: 'CANCELED' });
});
