/**
 * @jest-environment node
 *
 * BILL-4: what an org may do, from its plan, overrides, payer and standing; and
 * the guards every gate uses.
 */
type Row = Record<string, any>;
const NOW = new Date('2026-12-10T12:00:00Z');
const DAY = 86_400_000;
const at = (days: number) => new Date(NOW.getTime() + days * DAY);

const state = {
  plans: [] as Row[],
  accounts: new Map<string, Row>(),
  overrides: [] as Row[],
  config: new Map<string, unknown>(),
  orgs: new Map<string, Row>(),
  ancestors: new Set<string>(), // "ancestor>descendant"
  memberCarry: new Set<string>(), // orgs with a month carried this month from a member that left
};

const db = {
  billingPlan: { findMany: jest.fn(async () => state.plans) },
  billingAccount: {
    findUnique: jest.fn(async ({ where }: Row) => state.accounts.get(where.organizationId) ?? null),
    // poolMembers(): billed through the payer and still below it; live, or deleted (this month).
    findMany: jest.fn(async ({ where }: Row) =>
      [...state.accounts.values()].filter(
        (a) => a.billedByOrgId === where.billedByOrgId && state.ancestors.has(`${where.billedByOrgId}>${a.organizationId}`) && (where.organization.deletedAt === null ? !state.orgs.get(a.organizationId)?.deletedAt : !!state.orgs.get(a.organizationId)?.deletedAt),
      ),
    ),
  },
  // A month carried to an org from a member that left its pool (B6).
  billingUsageCarry: { findFirst: jest.fn(async ({ where }: Row) => (state.memberCarry.has(where.organizationId) ? { month: where.month } : null)) },
  billingOverride: {
    findMany: jest.fn(async ({ where }: Row) =>
      state.overrides
        .filter((o) => o.organizationId === where.organizationId && o.revokedAt === null)
        .sort((a, b) => a.createdAt - b.createdAt),
    ),
  },
  systemConfig: { findMany: jest.fn(async () => [...state.config].map(([key, value]) => ({ key, value }))) },
  organization: {
    findUnique: jest.fn(async ({ where }: Row) => {
      const o = state.orgs.get(where.id);
      return o ? { deletedAt: o.deletedAt ?? null, billingAccount: state.accounts.get(where.id) ?? null } : null;
    }),
  },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/ancestry', () => ({ isAncestor: jest.fn(async (a: string, d: string) => state.ancestors.has(`${a}>${d}`)) }));

import { logger } from '@/lib/logger';
import {
  billingConfig,
  clearPlanCache,
  planEnded,
  resetStrayDefaultLogForTests,
  entitlements,
  requireFeature,
  requireLimit,
  requirePaidStanding,
  requireNotFree,
  onFreePlan,
  standingOf,
} from '@/lib/billing/entitlements';

const GB = 1024 ** 3;
const PLANS: Row[] = [
  {
    key: 'free', name: 'Free', priceUsdMonthly: 0, selfServe: false, active: true, sortOrder: 0,
    limits: { sites: 1, customDomains: 0, buildsPerMonth: 0, llmBudgetUsdPerMonth: 0, storageBytes: 500 * 1024 ** 2 },
    features: { crmSync: false, photoCutouts: false, whiteLabel: false, childOrgs: false },
  },
  {
    key: 'starter', name: 'Starter', priceUsdMonthly: 99, selfServe: true, active: true, sortOrder: 1,
    limits: { sites: 1, customDomains: 0, buildsPerMonth: 20, llmBudgetUsdPerMonth: 100, storageBytes: 2 * GB },
    features: { crmSync: false, photoCutouts: false, whiteLabel: false, childOrgs: false },
  },
  {
    key: 'growth', name: 'Growth', priceUsdMonthly: 299, selfServe: true, active: true, sortOrder: 2,
    limits: { sites: 5, customDomains: 5, buildsPerMonth: 50, llmBudgetUsdPerMonth: 500, storageBytes: 10 * GB },
    features: { crmSync: true, photoCutouts: true, whiteLabel: false, childOrgs: false },
  },
  {
    key: 'enterprise', name: 'Enterprise', priceUsdMonthly: null, selfServe: false, active: true, sortOrder: 3,
    limits: { sites: null, customDomains: null, buildsPerMonth: 200, llmBudgetUsdPerMonth: 2000, storageBytes: 100 * GB },
    features: { crmSync: true, photoCutouts: true, whiteLabel: true, childOrgs: true },
  },
];

function account(organizationId: string, over: Row = {}) {
  const row = {
    organizationId, planKey: 'starter', status: 'ACTIVE', compedUntil: null, graceEndsAt: null, billedByOrgId: null,
    currentPeriodEnd: null, cancelAtPeriodEnd: false, pendingPlanKey: null, ...over,
  };
  state.accounts.set(organizationId, row);
  state.orgs.set(organizationId, { id: organizationId });
  return row;
}
let seq = 0;
function override(organizationId: string, over: Row = {}) {
  state.overrides.push({ organizationId, limits: null, features: null, expiresAt: null, revokedAt: null, createdAt: ++seq, ...over });
}

beforeEach(() => {
  jest.clearAllMocks();
  clearPlanCache();
  state.plans = PLANS.map((p) => ({ ...p }));
  state.accounts.clear();
  state.overrides = [];
  state.config.clear();
  state.orgs.clear();
  state.ancestors.clear();
  state.memberCarry.clear();
});

describe('the plan and standing an org gets', () => {
  it('an org without an account is on the default plan: Free, owing nothing, so in good standing (B14)', async () => {
    const e = await entitlements('o1', NOW);
    expect(e).toMatchObject({ plan: { key: 'free' }, status: 'NONE', standing: 'good', ended: false, defaulted: true, enforce: false, pool: null });
    expect(e.limits).toEqual({ sites: 1, customDomains: 0, buildsPerMonth: 0, llmBudgetUsdPerMonth: 0, storageBytes: 500 * 1024 ** 2 });
  });

  it('an account on Free is in good standing whatever its status says (B14)', async () => {
    account('o1', { planKey: 'free', status: 'NONE' });
    expect(await entitlements('o1', NOW)).toMatchObject({ plan: { key: 'free' }, standing: 'good', ended: false, defaulted: false });
  });

  it('an account on a paid plan with no payment is lapsed once payment is enforced', async () => {
    state.config.set('billing.enforce', true);
    account('o1', { planKey: 'starter', status: 'NONE' });
    expect(await entitlements('o1', NOW)).toMatchObject({ plan: { key: 'starter' }, status: 'NONE', standing: 'lapsed', enforce: true });
  });

  it.each([
    ['ACTIVE', {}, 'good'],
    ['TRIALING', {}, 'good'],
    ['COMPED', {}, 'good'],
    ['COMPED', { compedUntil: at(3) }, 'good'],
    ['COMPED', { compedUntil: at(-1) }, 'lapsed'],
    ['COMPED', { compedUntil: at(-1), graceEndsAt: at(2) }, 'grace'],
    ['PAST_DUE', { graceEndsAt: at(5) }, 'grace'],
    ['PAST_DUE', { graceEndsAt: at(-1) }, 'lapsed'],
    ['PAST_DUE', {}, 'lapsed'],
    ['UNPAID', {}, 'lapsed'],
    ['CANCELED', {}, 'lapsed'],
    ['INCOMPLETE', {}, 'lapsed'],
    ['NONE', { graceEndsAt: at(14) }, 'grace'],
  ])('%s %o is %s', (status, over, standing) => {
    expect(standingOf({ status: status as never, compedUntil: null, graceEndsAt: null, ...over }, NOW)).toBe(standing);
  });

  it('reads the account’s plan and Stripe dates', async () => {
    account('o1', { planKey: 'growth', currentPeriodEnd: at(20), cancelAtPeriodEnd: true, pendingPlanKey: 'starter' });
    expect(await entitlements('o1', NOW)).toMatchObject({
      plan: { key: 'growth', name: 'Growth', priceUsdMonthly: 299 },
      limits: { sites: 5 },
      features: { crmSync: true, childOrgs: false },
      currentPeriodEnd: at(20),
      cancelAtPeriodEnd: true,
      pendingPlanKey: 'starter',
      defaulted: false,
    });
  });
});

describe('overrides', () => {
  it('raise limits and grant features, newest winning, ignoring expired and revoked ones', async () => {
    account('o1');
    override('o1', { limits: { sites: 3 }, features: { crmSync: true } });
    override('o1', { limits: { sites: 4 } });
    override('o1', { limits: { sites: 99 }, expiresAt: at(-1) });
    override('o1', { limits: { sites: 98 }, revokedAt: at(-1) });
    override('o1', { limits: { customDomains: null } });
    const e = await entitlements('o1', NOW);
    expect(e.limits).toMatchObject({ sites: 4, customDomains: null, buildsPerMonth: 20 });
    expect(e.features).toMatchObject({ crmSync: true, photoCutouts: false });
  });

  it('ignore malformed values', async () => {
    account('o1');
    override('o1', { limits: { sites: -1, buildsPerMonth: 'lots', bogus: 7 }, features: { crmSync: 'yes' } });
    const e = await entitlements('o1', NOW);
    expect(e.limits).toMatchObject({ sites: 1, buildsPerMonth: 20 });
    expect(e.features.crmSync).toBe(false);
  });
});

describe('failing closed', () => {
  it('a plan with a missing or malformed limit allows 0 of it and says so', async () => {
    state.plans[1].limits = { sites: 1, customDomains: 'many', buildsPerMonth: 20, llmBudgetUsdPerMonth: 100 };
    account('o1');
    const e = await entitlements('o1', NOW);
    expect(e.limits).toMatchObject({ customDomains: 0, storageBytes: 0, sites: 1 });
    expect(logger.error).toHaveBeenCalledWith('Billing plan has a malformed limit', 'billing', expect.objectContaining({ limit: 'customDomains' }));
  });

  it('a feature that is not exactly true is off', async () => {
    state.plans[1].features = { crmSync: 'true', photoCutouts: 1 };
    account('o1');
    expect((await entitlements('o1', NOW)).features).toEqual({ crmSync: false, photoCutouts: false, whiteLabel: false, childOrgs: false, customComponents: false });
  });

  it('an account on a plan that does not exist is allowed nothing', async () => {
    account('o1', { planKey: 'gone' });
    const e = await entitlements('o1', NOW);
    expect(e.limits).toEqual({ sites: 0, customDomains: 0, buildsPerMonth: 0, llmBudgetUsdPerMonth: 0, storageBytes: 0 });
    expect(Object.values(e.features).some(Boolean)).toBe(false);
  });
});

describe('an org billed through an ancestor', () => {
  beforeEach(() => {
    account('party', { planKey: 'enterprise', status: 'PAST_DUE', graceEndsAt: at(4) });
    account('o1', { planKey: 'starter', status: 'NONE', billedByOrgId: 'party' });
    account('o2', { planKey: 'starter', status: 'NONE', billedByOrgId: 'party' });
    state.ancestors.add('party>o1').add('party>o2');
  });

  it('gets the payer’s plan and standing, and shares the payer’s builds and budget', async () => {
    const e = await entitlements('o1', NOW);
    expect(e).toMatchObject({ payerOrgId: 'party', plan: { key: 'enterprise' }, status: 'PAST_DUE', standing: 'grace' });
    expect(e.limits).toMatchObject({ sites: null, buildsPerMonth: 200 });
    expect(e.pool).toEqual({ orgIds: ['party', 'o1', 'o2'], members: 3, buildsPerMonth: 200, llmBudgetUsdPerMonth: 2000 });
  });

  it('an override on the child caps its share; one on the payer sizes the pool', async () => {
    override('o1', { limits: { buildsPerMonth: 30, llmBudgetUsdPerMonth: 250 } });
    override('party', { limits: { buildsPerMonth: 400 } });
    const e = await entitlements('o1', NOW);
    expect(e.limits).toMatchObject({ buildsPerMonth: 30, llmBudgetUsdPerMonth: 250 });
    expect(e.pool).toMatchObject({ buildsPerMonth: 400, llmBudgetUsdPerMonth: 2000 });
  });

  it('the payer’s own work is checked against the same pool (B6)', async () => {
    const e = await entitlements('party', NOW);
    expect(e).toMatchObject({ payerOrgId: 'party', plan: { key: 'enterprise' } });
    expect(e.pool).toEqual({ orgIds: ['party', 'o1', 'o2'], members: 3, buildsPerMonth: 200, llmBudgetUsdPerMonth: 2000 });
  });

  it('an org whose link no longer holds leaves the pool, for its payer and the rest', async () => {
    state.ancestors.delete('party>o2'); // o2 moved elsewhere (its month was carried to the party when it left)
    expect((await entitlements('o1', NOW)).pool).toMatchObject({ orgIds: ['party', 'o1'], members: 2 });
    expect((await entitlements('party', NOW)).pool).toMatchObject({ orgIds: ['party', 'o1'], members: 2 });
  });

  it('a payer whose last member left this month keeps its pool, so the month they spent still counts', async () => {
    state.ancestors.delete('party>o1');
    state.ancestors.delete('party>o2');
    expect((await entitlements('party', NOW)).pool).toBeNull();
    state.memberCarry.add('party'); // what o1 and o2 spent, carried to the party when they left
    expect((await entitlements('party', NOW)).pool).toEqual({ orgIds: ['party'], members: 1, buildsPerMonth: 200, llmBudgetUsdPerMonth: 2000 });
  });

  it('a deleted member shares nothing more, but what it spent this month still counts against the pool', async () => {
    state.orgs.set('o2', { id: 'o2', deletedAt: at(-1) });
    expect((await entitlements('party', NOW)).pool).toMatchObject({ orgIds: ['party', 'o1', 'o2'], members: 2 });
    expect((await entitlements('o1', NOW)).pool).toMatchObject({ orgIds: ['party', 'o1', 'o2'], members: 2 });
  });

  it('falls back to its own account once the payer is no longer an ancestor', async () => {
    state.ancestors.delete('party>o1');
    const e = await entitlements('o1', NOW);
    expect(e).toMatchObject({ payerOrgId: 'o1', plan: { key: 'starter' }, status: 'NONE', pool: null });
    expect(logger.warn).toHaveBeenCalled();
  });

  it('falls back when the payer is deleted, or is itself billed through someone (no chains)', async () => {
    state.orgs.set('party', { id: 'party', deletedAt: at(-1) });
    expect((await entitlements('o1', NOW)).payerOrgId).toBe('o1');
    state.orgs.set('party', { id: 'party' });
    state.accounts.get('party')!.billedByOrgId = 'state-party';
    expect((await entitlements('o1', NOW)).payerOrgId).toBe('o1');
  });
});

describe('the switches', () => {
  it('B14: new organizations always start on Free; any other stored default is ignored, and logged once per process', async () => {
    for (const stored of ['starter', 'enterprise', 'legacy', 'enterprse']) {
      resetStrayDefaultLogForTests();
      (logger.error as jest.Mock).mockClear();
      state.config.set('billing.defaultPlan', stored);
      expect(await entitlements('o1', NOW)).toMatchObject({ plan: { key: 'free' }, status: 'NONE', standing: 'good' });
      expect(logger.error).toHaveBeenCalledWith('billing.defaultPlan is not free; new organizations start on Free regardless', 'billing', { defaultPlan: stored });
    }
    // Every check reads the switches: the same stray row is not logged again.
    (logger.error as jest.Mock).mockClear();
    await billingConfig();
    await billingConfig();
    expect(logger.error).not.toHaveBeenCalled();
    state.config.set('billing.defaultPlan', 'free');
    expect(await billingConfig()).toEqual({ enforce: false, defaultPlan: 'free' });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('enforce is on only for a JSON true, not the string a stray form writes', async () => {
    state.config.set('billing.enforce', 'true');
    expect((await entitlements('o1', NOW)).enforce).toBe(false);
  });
});

describe('guards', () => {
  it('a lapsed org may not start paid work once payment is enforced', async () => {
    state.config.set('billing.enforce', true);
    account('o1', { status: 'CANCELED' });
    const r = await requirePaidStanding(await entitlements('o1', NOW), 'build');
    expect(r).toMatchObject({ ok: false, status: 402, reason: 'billing_lapsed', error: expect.stringContaining('Your sites stay live') });
  });

  it('with enforcement off a lapsed org is only logged', async () => {
    account('o1', { status: 'CANCELED' });
    expect(await requirePaidStanding(await entitlements('o1', NOW), 'build')).toBeNull();
    expect(logger.info).toHaveBeenCalledWith('Billing would refuse: not paid', 'billing', expect.objectContaining({ organizationId: 'o1', action: 'build' }));
  });

  it('grace and good standing pass', async () => {
    state.config.set('billing.enforce', true);
    account('o1', { status: 'PAST_DUE', graceEndsAt: at(1) });
    expect(await requirePaidStanding(await entitlements('o1', NOW), 'build')).toBeNull();
  });

  it('a child billed through a lapsed payer is told who pays', async () => {
    state.config.set('billing.enforce', true);
    account('party', { planKey: 'enterprise', status: 'UNPAID' });
    account('o1', { billedByOrgId: 'party' });
    state.ancestors.add('party>o1');
    expect((await requirePaidStanding(await entitlements('o1', NOW), 'build'))?.error).toMatch(/organization that pays for yours/);
  });

  it('B14: Free never builds, runs AI or publishes, enforced or not, and names the cheapest plan sold online', async () => {
    for (const enforce of [true, false]) {
      state.config.set('billing.enforce', enforce);
      const e = await entitlements('o1', NOW);
      expect(onFreePlan(e)).toBe(true);
      expect(await requirePaidStanding(e, 'build')).toEqual({
        ok: false,
        status: 402,
        reason: 'free_plan',
        upgrade: { needs: 'starter' },
        error: 'You’re on the Free plan, which is for drafts: building your site needs a paid plan.',
      });
      expect((await requirePaidStanding(e, 'editor AI'))?.error).toMatch(/writing with AI needs a paid plan/);
      expect(await requireNotFree(e, 'publish')).toMatchObject({ reason: 'free_plan', error: expect.stringMatching(/publishing needs a paid plan/) });
    }
  });

  it('B14: a paid plan, comped or bought, is never refused as Free', async () => {
    state.config.set('billing.enforce', true);
    for (const over of [{}, { status: 'COMPED', compReason: 'INTERNAL_TEST' }]) {
      account('o1', over);
      const e = await entitlements('o1', NOW);
      expect(await requireNotFree(e, 'build')).toBeNull();
      expect(await requireNotFree(e, 'publish')).toBeNull();
    }
  });

  it('B14: an org billed through a payer on Free is told it is the payer’s plan', async () => {
    account('party', { planKey: 'free', status: 'NONE' });
    account('o1', { billedByOrgId: 'party' });
    state.ancestors.add('party>o1');
    expect(await requirePaidStanding(await entitlements('o1', NOW), 'build')).toMatchObject({
      reason: 'free_plan',
      billedThrough: true,
      error: expect.stringMatching(/^The organization that pays for yours is on the Free plan/),
    });
  });

  it('B14: Free is never the plan an upgrade names, even from an ended plan', async () => {
    account('o1', { planKey: 'growth', status: 'CANCELED' });
    const e = await entitlements('o1', NOW);
    expect(await requireLimit(e, 'sites', 0)).toBeNull();
    expect((await requireLimit(e, 'sites', 1))?.upgrade?.needs).toBe('growth');
  });

  it('a missing feature names the cheapest plan that has it, never Free', async () => {
    account('o1');
    const e = await entitlements('o1', NOW);
    expect(await requireFeature(e, 'crmSync')).toMatchObject({ status: 402, reason: 'plan_feature', upgrade: { feature: 'crmSync', needs: 'growth' } });
    expect(await requireFeature(e, 'childOrgs')).toMatchObject({ upgrade: { needs: 'enterprise' } });
    expect(await requireFeature(e, 'crmSync')).toMatchObject({ error: 'Your Starter plan doesn’t include Salesforce and HubSpot sync.' });
  });

  it('a plan feature applies whether or not payment is enforced', async () => {
    account('o1');
    expect((await entitlements('o1', NOW)).enforce).toBe(false);
    expect(await requireFeature(await entitlements('o1', NOW), 'photoCutouts')).not.toBeNull();
  });

  it('a limit refuses past it and names a plan big enough', async () => {
    account('o1');
    const e = await entitlements('o1', NOW);
    expect(await requireLimit(e, 'sites', 0)).toBeNull();
    expect(await requireLimit(e, 'sites', 1)).toMatchObject({ reason: 'plan_limit', upgrade: { limit: 'sites', needs: 'growth' } });
    expect(await requireLimit(e, 'sites', 5)).toMatchObject({ upgrade: { needs: 'enterprise' } });
    expect((await requireLimit(e, 'customDomains', 0))?.error).toBe('Your Starter plan doesn’t include custom domains.');
    expect((await requireLimit(e, 'storageBytes', 2 * GB, 1))?.error).toMatch(/2 GB of media storage/);
  });

  it('an unlimited limit never refuses', async () => {
    account('o1', { planKey: 'enterprise' });
    expect(await requireLimit(await entitlements('o1', NOW), 'sites', 10_000)).toBeNull();
  });
});

describe('a Free org its payer stopped paying for (B4, B6, B14)', () => {
  // What moveLink writes for a Free child unlinked from a paying Growth payer on NOW.
  const unlinked = () => account('child', { planKey: 'growth', status: 'CANCELED', graceEndsAt: at(14), stripeSubscriptionId: null });

  it('day 1: in grace, with Growth’s limits and features, building and publishing', async () => {
    unlinked();
    state.config.set('billing.enforce', true);
    const e = await entitlements('child', at(1));
    expect(e).toMatchObject({ plan: { key: 'growth' }, standing: 'grace', ended: false, features: { crmSync: true, photoCutouts: true } });
    expect(e.limits.sites).toBe(5);
    expect(await requirePaidStanding(e, 'build')).toBeNull();
    expect(await requireNotFree(e, 'publish')).toBeNull();
  });

  it('day 15: ended, with no paid features and the ended limits; still publishes, but builds are refused under enforcement', async () => {
    unlinked();
    state.config.set('billing.enforce', true);
    const e = await entitlements('child', at(15));
    expect(e).toMatchObject({ plan: { key: 'growth' }, standing: 'lapsed', ended: true });
    expect(e.features).toEqual({ crmSync: false, photoCutouts: false, whiteLabel: false, childOrgs: false, customComponents: false });
    expect(e.limits).toEqual(PLANS[1].limits);
    // publishRefusal is requireNotFree(…, 'publish'): its live site can still be published and rolled back.
    expect(await requireNotFree(e, 'publish')).toBeNull();
    expect(await requirePaidStanding(e, 'build')).toMatchObject({ ok: false, status: 402, reason: 'billing_lapsed' });
  });
});

describe('a plan that ended (B13, BILL-23)', () => {
  it('a cancelled Growth subscription keeps no paid features and gets Starter’s limits', async () => {
    account('o1', { planKey: 'growth', status: 'CANCELED' });
    const e = await entitlements('o1', NOW);
    expect(e).toMatchObject({ plan: { key: 'growth' }, ended: true, standing: 'lapsed' });
    expect(e.features).toEqual({ crmSync: false, photoCutouts: false, whiteLabel: false, childOrgs: false, customComponents: false });
    expect(e.limits).toEqual(PLANS[1].limits);
  });

  it('an ended Enterprise plan loses white label and child organizations too', async () => {
    account('o1', { planKey: 'enterprise', status: 'CANCELED' });
    const e = await entitlements('o1', NOW);
    expect(e.features.whiteLabel).toBe(false);
    expect(e.features.childOrgs).toBe(false);
    expect(e.limits.sites).toBe(1);
  });

  it('an override on top still applies (staff can raise one org)', async () => {
    account('o1', { planKey: 'growth', status: 'CANCELED' });
    override('o1', { limits: { sites: 3 }, features: { crmSync: true } });
    const e = await entitlements('o1', NOW);
    expect(e.limits.sites).toBe(3);
    expect(e.features.crmSync).toBe(true);
  });

  it('an org billed through an ended payer gets the same', async () => {
    account('payer', { planKey: 'growth', status: 'CANCELED' });
    account('child', { planKey: 'enterprise', status: 'COMPED', billedByOrgId: 'payer' });
    state.ancestors.add('payer>child');
    const e = await entitlements('child', NOW);
    expect(e).toMatchObject({ ended: true, features: { crmSync: false } });
    expect(e.pool?.buildsPerMonth).toBe(20);
  });

  it('a past due plan in grace, a comp without a date or an active plan has not ended', async () => {
    for (const [status, over] of [['PAST_DUE', { stripeSubscriptionId: 'sub_1', graceEndsAt: at(2) }], ['COMPED', {}], ['ACTIVE', { stripeSubscriptionId: 'sub_1' }]] as const) {
      account('o1', { planKey: 'growth', status, ...over });
      const e = await entitlements('o1', NOW);
      expect(e.ended).toBe(false);
      expect(e.features.crmSync).toBe(true);
    }
  });

  it('with no self-serve plan on sale, nothing more can be added, but sites can still be rebuilt (B5)', async () => {
    state.plans = PLANS.map((p) => ({ ...p, selfServe: false }));
    account('o1', { planKey: 'growth', status: 'CANCELED' });
    expect((await entitlements('o1', NOW)).limits).toEqual({ sites: 0, customDomains: 0, buildsPerMonth: 50, llmBudgetUsdPerMonth: 0, storageBytes: 0 });
  });

  it('the floor is the cheapest plan on sale, whatever the sort order', async () => {
    state.plans = PLANS.map((p) => (p.key === 'starter' ? { ...p, sortOrder: 9 } : { ...p }));
    account('o1', { planKey: 'growth', status: 'CANCELED' });
    expect((await entitlements('o1', NOW)).limits).toEqual(PLANS[1].limits);
    state.plans = PLANS.map((p) => (p.key === 'starter' ? { ...p, active: false } : { ...p }));
    clearPlanCache();
    expect((await entitlements('o1', NOW)).limits).toEqual(PLANS[2].limits);
  });

  it('a cancelled plan keeps everything until its grace runs out (B4)', async () => {
    account('o1', { planKey: 'growth', status: 'CANCELED', stripeSubscriptionId: 'sub_1', graceEndsAt: at(3) });
    expect(await entitlements('o1', NOW)).toMatchObject({ ended: false, standing: 'grace', features: { crmSync: true } });
    expect(await entitlements('o1', at(4))).toMatchObject({ ended: true, features: { crmSync: false } });
  });

  it('letting renewals fail is no way to keep a plan: unpaid past its grace has ended (B13)', async () => {
    for (const status of ['PAST_DUE', 'UNPAID']) {
      account('o1', { planKey: 'growth', status, stripeSubscriptionId: 'sub_1', graceEndsAt: at(5) });
      expect(await entitlements('o1', NOW)).toMatchObject({ ended: false, features: { crmSync: true } });
      expect(await entitlements('o1', at(6))).toMatchObject({ ended: true, features: { crmSync: false }, limits: { sites: 1 } });
      account('o1', { planKey: 'growth', status, stripeSubscriptionId: 'sub_1', graceEndsAt: null });
      expect((await entitlements('o1', NOW)).ended).toBe(true);
    }
  });

  it('a plan our team arranged until a date has ended once past it (and its grace); an open-ended one has not', async () => {
    account('o1', { planKey: 'enterprise', status: 'COMPED', compedUntil: at(-1) });
    expect(await entitlements('o1', NOW)).toMatchObject({ ended: true, features: { whiteLabel: false } });
    account('o1', { planKey: 'enterprise', status: 'COMPED', compedUntil: at(-1), graceEndsAt: at(2) });
    expect((await entitlements('o1', NOW)).ended).toBe(false);
    account('o1', { planKey: 'enterprise', status: 'COMPED', compedUntil: null });
    expect((await entitlements('o1', NOW)).ended).toBe(false);
  });

  it('a paid plan never paid for (NONE, not Free) has ended once any grace is over: naming a plan gives nothing', async () => {
    account('o1', { planKey: 'enterprise', status: 'NONE' });
    const e = await entitlements('o1', NOW);
    expect(e).toMatchObject({ standing: 'lapsed', ended: true, features: { crmSync: false, whiteLabel: false, childOrgs: false } });
    expect(e.limits).toEqual(PLANS[1].limits);
    const row = { planKey: 'growth', status: 'NONE' as const, compedUntil: null, graceEndsAt: at(3), stripeSubscriptionId: null };
    expect(planEnded(row, NOW)).toBe(false); // in grace: full service (B4)
    expect(planEnded(row, at(4))).toBe(true);
    expect(planEnded({ ...row, graceEndsAt: null }, NOW)).toBe(true);
    // Free owes nothing, so never "ends".
    expect(planEnded({ ...row, planKey: 'free', graceEndsAt: null }, NOW)).toBe(false);
  });

  it('the guards say the plan ended, and any plan, even the one that ended, is a way back', async () => {
    account('o1', { planKey: 'growth', status: 'CANCELED' });
    const e = await entitlements('o1', NOW);
    expect(await requireFeature(e, 'crmSync')).toMatchObject({
      error: 'Your Growth plan has ended, so Salesforce and HubSpot sync isn’t included.',
      upgrade: { needs: 'growth' },
    });
    expect(await requireLimit(e, 'sites', 1)).toMatchObject({ upgrade: { needs: 'growth' } });
    expect((await requireLimit(e, 'sites', 1))?.error).toMatch(/has ended/);
  });
});
