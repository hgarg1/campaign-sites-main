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
  clearPlanCache,
  entitlements,
  requireFeature,
  requireLimit,
  requirePaidStanding,
  standingOf,
} from '@/lib/billing/entitlements';

const GB = 1024 ** 3;
const PLANS: Row[] = [
  {
    key: 'legacy', name: 'Legacy', priceUsdMonthly: null, selfServe: false, active: true, sortOrder: 0,
    limits: { sites: null, customDomains: null, buildsPerMonth: 50, llmBudgetUsdPerMonth: 500, storageBytes: null },
    features: { crmSync: true, photoCutouts: true, whiteLabel: true, childOrgs: true },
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
  it('an org without an account is on the default plan: legacy, comped, until launch', async () => {
    const e = await entitlements('o1', NOW);
    expect(e).toMatchObject({ plan: { key: 'legacy' }, status: 'COMPED', standing: 'good', defaulted: true, enforce: false, pool: null });
    expect(e.limits).toEqual({ sites: null, customDomains: null, buildsPerMonth: 50, llmBudgetUsdPerMonth: 500, storageBytes: null });
  });

  it('after launch an org without an account has a plan but no payment, so it is lapsed', async () => {
    state.config.set('billing.defaultPlan', 'starter');
    state.config.set('billing.enforce', true);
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
    expect((await entitlements('o1', NOW)).features).toEqual({ crmSync: false, photoCutouts: false, whiteLabel: false, childOrgs: false });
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
  it('a default plan that is not a known, active plan is ignored for legacy, and logged', async () => {
    state.config.set('billing.defaultPlan', 'enterprse');
    expect(await entitlements('o1', NOW)).toMatchObject({ plan: { key: 'legacy' }, status: 'COMPED' });
    expect(logger.error).toHaveBeenCalledWith('billing.defaultPlan is not an active plan; using legacy', 'billing', { defaultPlan: 'enterprse' });
    clearPlanCache();
    state.plans.find((p) => p.key === 'starter')!.active = false;
    state.config.set('billing.defaultPlan', 'starter');
    expect((await entitlements('o1', NOW)).plan.key).toBe('legacy');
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
    const r = requirePaidStanding(await entitlements('o1', NOW), 'build');
    expect(r).toMatchObject({ ok: false, status: 402, reason: 'billing_lapsed', error: expect.stringContaining('Your sites stay live') });
  });

  it('with enforcement off a lapsed org is only logged', async () => {
    account('o1', { status: 'CANCELED' });
    expect(requirePaidStanding(await entitlements('o1', NOW), 'build')).toBeNull();
    expect(logger.info).toHaveBeenCalledWith('Billing would refuse: not paid', 'billing', expect.objectContaining({ organizationId: 'o1', action: 'build' }));
  });

  it('grace and good standing pass', async () => {
    state.config.set('billing.enforce', true);
    account('o1', { status: 'PAST_DUE', graceEndsAt: at(1) });
    expect(requirePaidStanding(await entitlements('o1', NOW), 'build')).toBeNull();
  });

  it('a child billed through a lapsed payer is told who pays', async () => {
    state.config.set('billing.enforce', true);
    account('party', { planKey: 'enterprise', status: 'UNPAID' });
    account('o1', { billedByOrgId: 'party' });
    state.ancestors.add('party>o1');
    expect(requirePaidStanding(await entitlements('o1', NOW), 'build')?.error).toMatch(/organization that pays for yours/);
  });

  it('a missing feature names the cheapest plan that has it, never legacy', async () => {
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
