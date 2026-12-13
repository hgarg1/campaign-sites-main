/**
 * @jest-environment node
 *
 * BILL-6: what a system admin may change about an org's billing, and what is
 * refused: a comp over a live Stripe subscription, a federal committee comped
 * without counsel's sign-off, a payer that is not above the org, chains, another
 * org's override, prices.
 */
type Row = Record<string, any>;
const NOW = new Date('2026-12-10T12:00:00Z');
const DAY = 86_400_000;
const inDays = (d: number) => new Date(NOW.getTime() + d * DAY).toISOString();

const state = {
  orgs: new Map<string, Row>(),
  accounts: new Map<string, Row>(),
  overrides: [] as Row[],
  plans: new Map<string, Row>(),
  ancestors: new Set<string>(),
  defaultPlan: 'free',
};

const db: Record<string, any> = {
  // bill_through runs in a transaction holding an advisory lock.
  $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  $executeRaw: jest.fn(async () => 1),
  organization: {
    findUnique: jest.fn(async ({ where }: Row) => {
      const o = state.orgs.get(where.id);
      return o ? { id: o.id, deletedAt: o.deletedAt ?? null, billingAccount: state.accounts.get(o.id) ?? null } : null;
    }),
  },
  billingPlan: {
    findUnique: jest.fn(async ({ where }: Row) => state.plans.get(where.key) ?? null),
    update: jest.fn(async ({ where, data }: Row) => Object.assign(state.plans.get(where.key)!, data)),
  },
  billingAccount: {
    findUnique: jest.fn(async ({ where }: Row) => state.accounts.get(where.organizationId) ?? null),
    upsert: jest.fn(async ({ where, create }: Row) => {
      if (!state.accounts.has(where.organizationId)) state.accounts.set(where.organizationId, { billedByOrgId: null, fecCommitteeId: null, stripeSubscriptionId: null, graceEndsAt: null, ...create });
      return state.accounts.get(where.organizationId);
    }),
    update: jest.fn(async ({ where, data }: Row) => {
      const a = state.accounts.get(where.organizationId)!;
      const { plan, ...rest } = data;
      Object.assign(a, rest, plan ? { planKey: plan.connect.key } : {});
      return a;
    }),
    count: jest.fn(async ({ where }: Row) =>
      [...state.accounts.values()].filter((a) =>
        where.organizationId?.in
          ? where.organizationId.in.includes(a.organizationId) && !!a.fecCommitteeId
          : a.billedByOrgId === where.billedByOrgId,
      ).length,
    ),
    // The payer's roster (entitlements.poolMembers): billed through it and still below it.
    findMany: jest.fn(async ({ where }: Row) =>
      [...state.accounts.values()]
        .filter((a) => a.billedByOrgId === where.billedByOrgId && state.ancestors.has(`${where.billedByOrgId}>${a.organizationId}`) && (where.organization.deletedAt === null ? !state.orgs.get(a.organizationId)?.deletedAt : !!state.orgs.get(a.organizationId)?.deletedAt))
        .map((a) => ({ organizationId: a.organizationId })),
    ),
  },
  billingOverride: {
    create: jest.fn(async ({ data }: Row) => {
      const row = { id: `ov_${state.overrides.length + 1}`, revokedAt: null, ...data };
      state.overrides.push(row);
      return row;
    }),
    updateMany: jest.fn(async ({ where, data }: Row) => {
      const hits = state.overrides.filter((o) => o.id === where.id && o.organizationId === where.organizationId && o.revokedAt === null);
      hits.forEach((o) => Object.assign(o, data));
      return { count: hits.length };
    }),
  },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/ancestry', () => ({
  isAncestor: jest.fn(async (a: string, d: string) => state.ancestors.has(`${a}>${d}`)),
  getDescendantIds: jest.fn(async () => []),
}));
// What a member ran and spent this month, kept in its payer's month when it leaves (B6).
const carryMemberMonth = jest.fn(async (_tx: unknown, _member: string, _payer: string) => ({ runs: 2, spentUsd: 3.5 }));
jest.mock('@/lib/billing/budget', () => ({
  ...jest.requireActual('@/lib/billing/budget'),
  carryMemberMonth: (...a: [unknown, string, string]) => carryMemberMonth(...a),
}));
jest.mock('@/lib/billing/entitlements', () => ({
  ...jest.requireActual('@/lib/billing/entitlements'),
  billingConfig: jest.fn(async () => ({ enforce: false, defaultPlan: state.defaultPlan })),
  billingPlans: jest.fn(async () => state.plans),
  clearPlanCache: jest.fn(),
}));

import { applyAdminBillingAction, attemptSummary, parseLimitInput, updatePlan } from '@/lib/billing/admin';
import { clearPlanCache } from '@/lib/billing/entitlements';

const act = (org: string, body: Row) => applyAdminBillingAction(org, body, 'admin_1', NOW);
/** A payer on a paid plan (B14: a payer on Free pays for nothing). */
const paying = (...ids: string[]) =>
  ids.forEach((id) => state.accounts.set(id, { organizationId: id, planKey: 'growth', status: 'ACTIVE', compApprovedBy: null, billedByOrgId: null, graceEndsAt: null }));
const LIMITS = { sites: 1, customDomains: 0, buildsPerMonth: 20, llmBudgetUsdPerMonth: 100, storageBytes: 2 };
const FEATURES = { crmSync: false, photoCutouts: false, whiteLabel: false, childOrgs: false, customComponents: false };

beforeEach(() => {
  state.orgs = new Map(['party', 'county', 'city', 'other'].map((id) => [id, { id }]));
  state.accounts = new Map();
  state.overrides = [];
  state.plans = new Map(
    ['free', 'starter', 'growth'].map((key) => [key, { key, active: true, limits: LIMITS, features: FEATURES }]),
  );
  state.plans.set('old', { key: 'old', active: false, limits: LIMITS, features: FEATURES });
  state.ancestors = new Set(['party>county', 'party>city', 'county>city']);
  state.defaultPlan = 'free';
  jest.clearAllMocks();
});

describe('set_comp', () => {
  const comp = (over: Row = {}) => ({ action: 'set_comp', planKey: 'growth', reason: 'SALES_CONTRACT', note: 'Signed 2027 contract', ...over });

  it('comps an org onto a plan, creating its account the first time', async () => {
    const r = await act('county', comp({ until: inDays(365) }));
    expect(r.ok).toBe(true);
    expect(state.accounts.get('county')).toMatchObject({ planKey: 'growth', status: 'COMPED', compReason: 'SALES_CONTRACT', graceEndsAt: null });
    expect(state.accounts.get('county')!.compedUntil).toEqual(new Date(inDays(365)));
  });

  it('needs a known active plan, a listed reason and a note', async () => {
    expect(await act('county', comp({ planKey: 'old' }))).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', comp({ planKey: 'nope' }))).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', comp({ reason: 'FRIEND' }))).toMatchObject({ ok: false, status: 400 });
    // Phase 7: Legacy is no reason any more; B14: Free is where an org starts, never arranged.
    expect(await act('county', comp({ reason: 'LEGACY' }))).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', comp({ planKey: 'free' }))).toMatchObject({ ok: false, status: 400, error: expect.stringContaining('Free isn’t arranged') });
    expect(await act('county', comp({ note: '  ' }))).toMatchObject({ ok: false, status: 400 });
  });

  it('refuses an end date in the past or years away', async () => {
    expect(await act('county', comp({ until: inDays(-1) }))).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', comp({ until: inDays(4 * 366) }))).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', comp({ until: 'soon' }))).toMatchObject({ ok: false, status: 400 });
  });

  it('refuses over a live Stripe subscription, so the org is not charged and comped at once', async () => {
    state.accounts.set('county', { organizationId: 'county', planKey: 'starter', status: 'PAST_DUE', stripeSubscriptionId: 'sub_1' });
    expect(await act('county', comp())).toMatchObject({ ok: false, status: 409 });
    state.accounts.get('county')!.status = 'CANCELED';
    expect(await act('county', comp())).toMatchObject({ ok: true });
  });

  it("a federal committee's comp needs counsel's sign-off, which is recorded (B9)", async () => {
    state.accounts.set('county', { organizationId: 'county', planKey: 'starter', status: 'NONE', fecCommitteeId: 'C00123456' });
    expect(await act('county', comp())).toMatchObject({ ok: false, status: 422 });
    expect(await act('county', comp({ approvedBy: 'J. Counsel, 2026-12-09' }))).toMatchObject({ ok: true });
    expect(state.accounts.get('county')).toMatchObject({ compApprovedBy: 'J. Counsel, 2026-12-09', compApprovedAt: NOW });
  });

  it('404s for an org that does not exist', async () => {
    expect(await act('ghost', comp())).toMatchObject({ ok: false, status: 404 });
  });
});

describe('set_fec', () => {
  it('takes C and 8 digits, upper-cases it, and clears with null', async () => {
    state.accounts.set('county', { organizationId: 'county', planKey: 'starter', status: 'NONE', fecCommitteeId: null, billedByOrgId: null });
    expect(await act('county', { action: 'set_fec', fecCommitteeId: 'c00123456' })).toMatchObject({ ok: true });
    expect(state.accounts.get('county')!.fecCommitteeId).toBe('C00123456');
    expect(await act('county', { action: 'set_fec', fecCommitteeId: 'C123' })).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', { action: 'set_fec', fecCommitteeId: 42 })).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', { action: 'set_fec', fecCommitteeId: null })).toMatchObject({ ok: true });
    expect(state.accounts.get('county')!.fecCommitteeId).toBeNull();
  });

  it("an id set after a comp needs counsel's sign-off on that comp, so B9 cannot be stepped round", async () => {
    await act('county', { action: 'set_comp', planKey: 'growth', reason: 'SALES_CONTRACT', note: 'Contract' });
    expect(await act('county', { action: 'set_fec', fecCommitteeId: 'C00123456' })).toMatchObject({ ok: false, status: 422 });
    expect(state.accounts.get('county')!.fecCommitteeId).toBeNull();
    expect(await act('county', { action: 'set_fec', fecCommitteeId: 'C00123456', approvedBy: 'J. Counsel' })).toMatchObject({ ok: true });
    expect(state.accounts.get('county')).toMatchObject({ fecCommitteeId: 'C00123456', compApprovedBy: 'J. Counsel', compApprovedAt: NOW });
  });
});

describe('an org whose plan comes from a payer', () => {
  beforeEach(async () => {
    paying('party');
    await act('city', { action: 'bill_through', payerOrgId: 'party', reason: 'Party pays' });
  });

  it('refuses a comp or grace on it, which would change nothing', async () => {
    expect(await act('city', { action: 'set_comp', planKey: 'growth', reason: 'SALES_CONTRACT', note: 'x' })).toMatchObject({ ok: false, status: 409 });
    expect(await act('city', { action: 'extend_grace', until: inDays(10), reason: 'x' })).toMatchObject({ ok: false, status: 409 });
  });

  it('once the link no longer holds, its own account can be changed again', async () => {
    state.ancestors.delete('party>city');
    expect(await act('city', { action: 'extend_grace', until: inDays(10), reason: 'x' })).toMatchObject({ ok: true });
  });

  it('gets 14 days of grace when its payer stops paying and its own plan has ended', async () => {
    Object.assign(state.accounts.get('city')!, { planKey: 'starter', status: 'CANCELED' });
    expect(await act('city', { action: 'bill_through', payerOrgId: null, reason: 'Party stops' })).toMatchObject({ ok: true });
    expect(state.accounts.get('city')).toMatchObject({ billedByOrgId: null, graceEndsAt: new Date(inDays(14)) });
  });

  it('B14: on Free of its own, it keeps the payer’s plan as an ended one, with the 14 days of grace (B4), so its site still publishes', async () => {
    expect(state.accounts.get('city')).toMatchObject({ planKey: 'free', status: 'NONE' });
    expect(await act('city', { action: 'bill_through', payerOrgId: null, reason: 'Party stops' })).toMatchObject({
      ok: true,
      changes: { billedByOrgId: null, planKey: 'growth', graceEndsAt: inDays(14) },
    });
    expect(state.accounts.get('city')).toMatchObject({ billedByOrgId: null, planKey: 'growth', status: 'CANCELED', graceEndsAt: new Date(inDays(14)) });
  });

  it('keeps no new grace when its own plan is still good', async () => {
    Object.assign(state.accounts.get('city')!, { planKey: 'starter', status: 'COMPED', compedUntil: null });
    expect(await act('city', { action: 'bill_through', payerOrgId: null, reason: 'Party stops' })).toMatchObject({ ok: true });
    expect(state.accounts.get('city')).toMatchObject({ planKey: 'starter', graceEndsAt: null });
  });
});

it('refuses any change to a deleted organization', async () => {
  state.orgs.get('county')!.deletedAt = NOW;
  expect(await act('county', { action: 'add_override', limits: { sites: 3 }, reason: 'x' })).toMatchObject({ ok: false, status: 409 });
});

describe('overrides', () => {
  it('adds an override with only known limits and features, and a reason', async () => {
    const r = await act('county', { action: 'add_override', limits: { sites: 3, storageBytes: 'unlimited' }, features: { crmSync: true }, reason: 'Pilot' });
    expect(r.ok).toBe(true);
    expect(state.overrides[0]).toMatchObject({ organizationId: 'county', limits: { sites: 3, storageBytes: null }, features: { crmSync: true }, grantedById: 'admin_1' });
  });

  it('refuses unknown keys, bad values, an empty override and no reason', async () => {
    for (const body of [
      { limits: { seats: 3 } },
      { limits: { sites: -1 } },
      { limits: { sites: 1.5 } },
      { limits: { sites: '3' } },
      { limits: { sites: null } }, // a value a form failed to read is not "unlimited"
      { limits: { sites: 'Unlimited!' } },
      { features: { crmSync: 'yes' } },
      { features: { teleport: true } },
      { limits: {}, features: {} },
    ]) {
      expect(await act('county', { action: 'add_override', reason: 'x', ...body })).toMatchObject({ ok: false, status: 400 });
    }
    expect(await act('county', { action: 'add_override', limits: { sites: 3 } })).toMatchObject({ ok: false, status: 400 });
    expect(state.overrides).toHaveLength(0);
  });

  it('allows cents on the AI budget only', () => {
    expect(parseLimitInput({ llmBudgetUsdPerMonth: 12.5 }, { complete: false })).toEqual({ llmBudgetUsdPerMonth: 12.5 });
    expect(typeof parseLimitInput({ buildsPerMonth: 12.5 }, { complete: false })).toBe('string');
  });

  it("revokes the org's own active override, and not another org's", async () => {
    await act('county', { action: 'add_override', limits: { sites: 3 }, reason: 'Pilot' });
    expect(await act('other', { action: 'revoke_override', overrideId: 'ov_1', reason: 'x' })).toMatchObject({ ok: false, status: 404 });
    expect(await act('county', { action: 'revoke_override', overrideId: 'ov_1' })).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', { action: 'revoke_override', overrideId: 'ov_1', reason: 'Pilot over' })).toMatchObject({ ok: true });
    expect(state.overrides[0]).toMatchObject({ revokedAt: NOW, revokedById: 'admin_1' });
    expect(await act('county', { action: 'revoke_override', overrideId: 'ov_1', reason: 'again' })).toMatchObject({ ok: false, status: 404 });
  });
});

describe('bill_through', () => {
  const through = (payerOrgId: unknown, reason = 'Party pays') => ({ action: 'bill_through', payerOrgId, reason });
  beforeEach(() => paying('party', 'county'));

  it('B14: refuses a payer on Free, with or without an account', async () => {
    state.accounts.delete('party');
    expect(await act('city', through('party'))).toMatchObject({ ok: false, status: 400, error: expect.stringContaining('on the Free plan') });
    state.accounts.set('party', { organizationId: 'party', planKey: 'free', status: 'NONE', billedByOrgId: null });
    expect(await act('city', through('party'))).toMatchObject({ ok: false, status: 400, error: expect.stringContaining('on the Free plan') });
    expect(state.accounts.get('city')?.billedByOrgId ?? null).toBeNull();
  });

  it('bills an org through an organization above it, and back to itself', async () => {
    expect(await act('city', through('party'))).toMatchObject({ ok: true });
    expect(state.accounts.get('city')!.billedByOrgId).toBe('party');
    expect(await act('city', through(null))).toMatchObject({ ok: true });
    expect(state.accounts.get('city')!.billedByOrgId).toBeNull();
  });

  it('refuses itself, an org not above it, a deleted payer, and no reason', async () => {
    expect(await act('city', through('city'))).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', through('city'))).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', through('other'))).toMatchObject({ ok: false, status: 400 });
    state.orgs.get('party')!.deletedAt = NOW;
    expect(await act('county', through('party'))).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', { action: 'bill_through', payerOrgId: 'party' })).toMatchObject({ ok: false, status: 400 });
  });

  it('allows no chains: a payer that is itself billed through, or an org others are billed through', async () => {
    await act('county', through('party'));
    expect(await act('city', through('county'))).toMatchObject({ ok: false, status: 400 });
    await act('county', through(null));
    await act('city', through('county'));
    expect(await act('county', through('party'))).toMatchObject({ ok: false, status: 409 });
  });

  it('refuses while the org pays through Stripe, so it would not pay twice', async () => {
    state.accounts.set('city', { organizationId: 'city', planKey: 'starter', status: 'ACTIVE', stripeSubscriptionId: 'sub_1', billedByOrgId: null });
    expect(await act('city', through('party'))).toMatchObject({ ok: false, status: 409 });
  });

  it('keeps the month a member spent in its old payer’s pool when the link moves or ends (B6)', async () => {
    await act('city', through('party'));
    expect(carryMemberMonth).not.toHaveBeenCalled();
    const moved = await act('city', through('county'));
    expect(moved).toMatchObject({ ok: true, changes: { billedByOrgId: 'county', previous: 'party', carried: { runs: 2, spentUsd: 3.5 } } });
    expect(carryMemberMonth).toHaveBeenLastCalledWith(db, 'city', 'party', NOW);
    expect(await act('city', through(null))).toMatchObject({ ok: true, changes: { previous: 'county' } });
    expect(carryMemberMonth).toHaveBeenLastCalledWith(db, 'city', 'county', NOW);
    expect(await act('city', through(null))).toMatchObject({ ok: true });
    expect(carryMemberMonth).toHaveBeenCalledTimes(2);
  });

  it('a link gone stale but not yet settled still carries: counting twice is the safe side', async () => {
    await act('city', through('party'));
    state.ancestors.delete('party>city');
    await act('city', through(null));
    expect(carryMemberMonth).toHaveBeenCalledWith(db, 'city', 'party', NOW);
  });

  it('a federal committee billed through an org on an arranged plan needs counsel’s sign-off (B9)', async () => {
    state.accounts.set('city', { organizationId: 'city', planKey: 'starter', status: 'NONE', fecCommitteeId: 'C00123456', compApprovedBy: null, billedByOrgId: null });
    // The party is on a plan our team arranged, with nobody's sign-off.
    state.accounts.set('party', { organizationId: 'party', planKey: 'growth', status: 'COMPED', compApprovedBy: null, billedByOrgId: null });
    expect(await act('city', through('party'))).toMatchObject({ ok: false, status: 422 });
    expect(state.accounts.get('city')!.billedByOrgId).toBeNull();
    // Recorded in the audit row (changes), not over the org's own comp sign-off.
    expect(await act('city', { ...through('party'), approvedBy: 'J. Counsel, 2026-12-09' })).toMatchObject({ ok: true, changes: { compApprovedBy: 'J. Counsel, 2026-12-09' } });
    expect(state.accounts.get('city')).toMatchObject({ billedByOrgId: 'party', compApprovedBy: null });
  });

  it('a sign-off covers one arrangement: every new one through a comped payer asks again', async () => {
    state.accounts.set('city', { organizationId: 'city', planKey: 'starter', status: 'NONE', fecCommitteeId: 'C00123456', compApprovedBy: 'Counsel, for P', billedByOrgId: null });
    // The party's comp was signed off (for someone else); the county comped as a test, with none.
    state.accounts.set('party', { organizationId: 'party', planKey: 'growth', status: 'COMPED', compApprovedBy: 'Counsel', billedByOrgId: null });
    state.accounts.set('county', { organizationId: 'county', planKey: 'growth', status: 'COMPED', compApprovedBy: null, billedByOrgId: null });
    expect(await act('city', through('party'))).toMatchObject({ ok: false, status: 422 });
    expect(await act('city', { ...through('party'), approvedBy: 'Counsel, for city via party' })).toMatchObject({ ok: true });
    expect(await act('city', through('county'))).toMatchObject({ ok: false, status: 422 });
  });

  it('no sign-off is asked of a payer that pays its way', async () => {
    state.accounts.set('city', { organizationId: 'city', planKey: 'starter', status: 'NONE', fecCommitteeId: 'C00123456', compApprovedBy: null, billedByOrgId: null });
    state.accounts.set('county', { organizationId: 'county', planKey: 'growth', status: 'ACTIVE', compApprovedBy: null, billedByOrgId: null });
    expect(await act('city', through('county'))).toMatchObject({ ok: true });
  });

  it('a sign-off for a payer’s arrangement never overwrites the sign-off of the org’s own comp', async () => {
    state.accounts.set('county', { organizationId: 'county', planKey: 'growth', status: 'COMPED', fecCommitteeId: 'C00123456', compApprovedBy: 'Own counsel', billedByOrgId: null });
    state.accounts.set('party', { organizationId: 'party', planKey: 'growth', status: 'COMPED', compApprovedBy: null, billedByOrgId: null });
    expect(await act('county', { ...through('party'), approvedBy: 'Party counsel' })).toMatchObject({ ok: true, changes: { compApprovedBy: 'Party counsel' } });
    await act('county', through(null));
    expect(state.accounts.get('county')!.compApprovedBy).toBe('Own counsel');
  });
});

describe('B9 through a payer', () => {
  it('an FEC id on an org a comped payer pays for needs counsel’s sign-off', async () => {
    state.accounts.set('party', { organizationId: 'party', planKey: 'growth', status: 'COMPED', compApprovedBy: null, billedByOrgId: null });
    await act('city', { action: 'bill_through', payerOrgId: 'party', reason: 'Party pays' });
    state.accounts.get('city')!.status = 'NONE';
    expect(await act('city', { action: 'set_fec', fecCommitteeId: 'C00123456' })).toMatchObject({ ok: false, status: 422 });
    expect(await act('city', { action: 'set_fec', fecCommitteeId: 'C00123456', approvedBy: 'Counsel' })).toMatchObject({ ok: true, changes: { compApprovedBy: 'Counsel' } });
    // The payer's arrangement: in the audit row, not on the org's account.
    expect(state.accounts.get('city')!.fecCommitteeId).toBe('C00123456');
    expect(state.accounts.get('city')!.compApprovedBy ?? null).toBeNull();
  });

  it('a comp for a payer of a federal committee needs counsel’s sign-off, even if one was given before', async () => {
    state.accounts.set('city', { organizationId: 'city', planKey: 'starter', status: 'NONE', fecCommitteeId: 'C00123456', compApprovedBy: 'Counsel, earlier', billedByOrgId: 'party' });
    const comp = { action: 'set_comp', planKey: 'growth', reason: 'SALES_CONTRACT', note: 'Party deal' };
    expect(await act('party', comp)).toMatchObject({ ok: false, status: 422 });
    expect(await act('party', { ...comp, approvedBy: 'Counsel' })).toMatchObject({ ok: true });
  });
});

describe('extend_grace', () => {
  it('B14: refuses an org on Free, which owes nothing, and creates no account for it', async () => {
    expect(await act('county', { action: 'extend_grace', until: inDays(30), reason: 'x' })).toMatchObject({ ok: false, status: 400, error: expect.stringContaining('Free plan') });
    expect(state.accounts.has('county')).toBe(false);
  });

  it('sets grace up to 90 days ahead, with a reason', async () => {
    state.accounts.set('county', { organizationId: 'county', planKey: 'starter', status: 'CANCELED', billedByOrgId: null, graceEndsAt: null, stripeSubscriptionId: null });
    expect(await act('county', { action: 'extend_grace', until: inDays(30), reason: 'Card replaced' })).toMatchObject({ ok: true });
    expect(state.accounts.get('county')!.graceEndsAt).toEqual(new Date(inDays(30)));
    expect(await act('county', { action: 'extend_grace', until: inDays(91), reason: 'x' })).toMatchObject({ ok: false, status: 400 });
    // The 90th day, through its end (UTC), as the form sends it.
    const day90 = new Date(NOW.getTime() + 90 * DAY).toISOString().slice(0, 10);
    expect(await act('county', { action: 'extend_grace', until: `${day90}T23:59:59.000Z`, reason: 'x' })).toMatchObject({ ok: true });
    expect(await act('county', { action: 'extend_grace', reason: 'x' })).toMatchObject({ ok: false, status: 400 });
    expect(await act('county', { action: 'extend_grace', until: inDays(10) })).toMatchObject({ ok: false, status: 400 });
  });
});

it('an AI budget above every plan’s, unlimited or not, needs an end date', async () => {
  expect(await act('county', { action: 'add_override', limits: { llmBudgetUsdPerMonth: 'unlimited' }, reason: 'x' })).toMatchObject({ ok: false, status: 400 });
  expect(await act('county', { action: 'add_override', limits: { llmBudgetUsdPerMonth: 'unlimited' }, reason: 'x', expiresAt: inDays(30) })).toMatchObject({ ok: true });
  expect(await act('county', { action: 'add_override', limits: { llmBudgetUsdPerMonth: 1e12 }, reason: 'x' })).toMatchObject({ ok: false, status: 400 });
  // The largest plan's budget is 100; a retired plan's does not count.
  expect(await act('county', { action: 'add_override', limits: { llmBudgetUsdPerMonth: 100 }, reason: 'x' })).toMatchObject({ ok: true });
  expect(await act('county', { action: 'add_override', limits: { llmBudgetUsdPerMonth: 101 }, reason: 'x' })).toMatchObject({ ok: false, status: 400 });
});

it('the audit summary of a refused request keeps only short, known fields', () => {
  const s = attemptSummary({ action: 'add_override', reason: 'r'.repeat(5000), limits: { sites: 1, ['x'.repeat(100)]: 2 }, junk: 'y'.repeat(1e5) });
  expect(s).toEqual({ action: 'add_override', reason: 'r'.repeat(500), limitKeys: ['sites', 'x'.repeat(40)] });
});

it('refuses an unknown action', async () => {
  expect(await act('county', { action: 'delete_everything' })).toMatchObject({ ok: false, status: 400 });
});

describe('updatePlan', () => {
  it('replaces limits and features whole, needs a reason, and clears the plan cache', async () => {
    const r = await updatePlan('starter', { limits: { ...LIMITS, sites: 2 }, features: { ...FEATURES, crmSync: true }, reason: 'More sites' });
    expect(r.ok).toBe(true);
    expect(state.plans.get('starter')).toMatchObject({ limits: { sites: 2 }, features: { crmSync: true } });
    expect(clearPlanCache).toHaveBeenCalled();
    expect(await updatePlan('starter', { limits: { ...LIMITS, sites: 3 } })).toMatchObject({ ok: false, status: 400 });
  });

  it('refuses a partial limit set, which would zero the missing limits', async () => {
    expect(await updatePlan('starter', { limits: { sites: 2 }, reason: 'x' })).toMatchObject({ ok: false, status: 400 });
  });

  it('refuses price and self-serve changes, retiring Free, and unknown plans', async () => {
    expect(await updatePlan('starter', { priceUsdMonthly: 1, reason: 'x' })).toMatchObject({ ok: false, status: 400 });
    expect(await updatePlan('starter', { selfServe: false, reason: 'x' })).toMatchObject({ ok: false, status: 400 });
    expect(await updatePlan('free', { active: false, reason: 'x' })).toMatchObject({ ok: false, status: 400, error: expect.stringContaining('new organizations start on it') });
    expect(await updatePlan('nope', { active: false, reason: 'x' })).toMatchObject({ ok: false, status: 404 });
    expect(await updatePlan('starter', { reason: 'x' })).toMatchObject({ ok: false, status: 400 });
  });
});
