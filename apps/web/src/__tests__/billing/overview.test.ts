/**
 * @jest-environment node
 *
 * BILL-17: the admin billing overview. MRR from what live subscriptions cost a month (past due
 * counts, trials do not; a row synced before the amount was kept counts at list price); plans by
 * status for organizations paying for themselves; the lists of what needs attention; a payer's
 * organizations with this month's use, grouped in one read.
 */
type Row = Record<string, any>;

const db: Record<string, any> = {
  billingAccount: { groupBy: jest.fn(), count: jest.fn(), findMany: jest.fn() },
  organization: { count: jest.fn(async () => 4), findMany: jest.fn(), findUnique: jest.fn() },
  billingOverride: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
  billingEvent: { findMany: jest.fn(async () => []) },
  billingUsageCarry: { groupBy: jest.fn(async () => []) },
  $queryRaw: jest.fn(async () => []),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
const PLANS = new Map<string, Row>([
  ['free', { key: 'free', name: 'Free', active: true, sortOrder: 0, priceUsdMonthly: 0 }],
  ['starter', { key: 'starter', name: 'Starter', active: true, sortOrder: 1, priceUsdMonthly: 99 }],
  ['growth', { key: 'growth', name: 'Growth', active: true, sortOrder: 2, priceUsdMonthly: 299 }],
  ['old', { key: 'old', name: 'Old', active: false, sortOrder: 9, priceUsdMonthly: 10 }],
]);
const billedThrough = jest.fn(async (_p: string) => ['m1', 'm2']);
jest.mock('@/lib/billing/entitlements', () => ({
  FREE_PLAN: 'free',
  billingPlans: jest.fn(async () => PLANS),
  billingConfig: jest.fn(async () => ({ enforce: false, defaultPlan: 'free' })),
  billedThrough: (p: string) => billedThrough(p),
  entitlements: jest.fn(async () => ({ plan: { name: 'Growth' }, limits: { buildsPerMonth: 50, llmBudgetUsdPerMonth: 500 } })),
}));
const monthlyUsage = jest.fn(async (..._a: unknown[]) => ({ runs: 7, spentUsd: 42.5 }));
jest.mock('@/lib/billing/budget', () => ({
  ...jest.requireActual('@/lib/billing/budget'),
  monthlyUsage: (...a: unknown[]) => monthlyUsage(...a),
}));

import { billingOverview, payerUsage } from '@/lib/billing/overview';

const NOW = new Date('2026-12-12T10:00:00Z');
const org = (name: string) => ({ organization: { name } });

beforeEach(() => {
  jest.clearAllMocks();
  db.billingAccount.groupBy.mockImplementation(async ({ by }: Row) =>
    by.includes('billedByOrgId')
      ? [{ billedByOrgId: 'p1', _count: { _all: 2 } }, { billedByOrgId: 'p2', _count: { _all: 9 } }]
      : [
          { planKey: 'free', status: 'NONE', _count: { _all: 40 } },
          { planKey: 'starter', status: 'NONE', _count: { _all: 0 } },
          { planKey: 'starter', status: 'ACTIVE', _count: { _all: 3 } },
          { planKey: 'starter', status: 'PAST_DUE', _count: { _all: 1 } },
          { planKey: 'old', status: 'CANCELED', _count: { _all: 2 } },
        ],
  );
  db.billingAccount.count.mockImplementation(async ({ where }: Row) => (where.billedByOrgId ? 11 : where.OR?.[0]?.status ? 2 : 5));
  db.billingAccount.findMany.mockImplementation(async ({ where }: Row) => {
    if (where.status?.in?.includes('TRIALING')) {
      return [
        { planKey: 'starter', status: 'ACTIVE', stripeMonthlyCents: 9900 },
        { planKey: 'starter', status: 'PAST_DUE', stripeMonthlyCents: 9900 },
        // An Enterprise year at $12,000: $1,000 a month.
        { planKey: 'enterprise', status: 'ACTIVE', stripeMonthlyCents: 100_000 },
        // Synced before the amount was kept: the plan's list price.
        { planKey: 'growth', status: 'ACTIVE', stripeMonthlyCents: null },
        // An Enterprise year synced before the amount was kept: the price our team set, a twelfth.
        { planKey: 'enterprise', status: 'ACTIVE', stripeMonthlyCents: null, enterpriseAmountCents: 600_000, enterpriseInterval: 'year' },
        { planKey: 'growth', status: 'TRIALING', stripeMonthlyCents: 29900 },
      ];
    }
    if (where.status === 'COMPED') return [{ organizationId: 'c1', planKey: 'growth', compReason: 'SALES_CONTRACT', compedUntil: new Date('2026-12-30T00:00:00Z'), ...org('Comped Co') }];
    if (where.OR?.[0]?.status) return [{ organizationId: 'd1', planKey: 'starter', status: 'PAST_DUE', graceEndsAt: new Date('2026-12-20T00:00:00Z'), compedUntil: null, ...org('Late Co') }];
    return [{ organizationId: 'e1', planKey: 'starter', status: 'CANCELED', graceEndsAt: new Date('2026-12-01T00:00:00Z'), compedUntil: null, ...org('Gone Co') }];
  });
  db.billingEvent.findMany.mockResolvedValue([
    { eventId: 'evt_r', type: 'charge.refunded', organizationId: 'd1', amountCents: 4900, processedAt: NOW },
    { eventId: 'evt_d', type: 'charge.dispute.created', organizationId: null, amountCents: null, processedAt: NOW },
  ]);
  db.organization.findMany.mockResolvedValue([{ id: 'd1', name: 'Late Co' }, { id: 'p2', name: 'State Party' }, { id: 'p1', name: 'County Party' }]);
});

describe('billingOverview', () => {
  it('MRR counts live subscriptions a month, past due included, trials not', async () => {
    const o = await billingOverview(NOW);
    expect(o.mrrUsd).toBe(99 + 99 + 1000 + 299 + 500);
    expect(o).toMatchObject({ paying: 5, trialing: 1 });
  });

  it('plans by status for those paying for themselves; the rest counted apart', async () => {
    const o = await billingOverview(NOW);
    expect(o.plans.map((p) => p.key)).toEqual(['free', 'starter', 'growth', 'old']);
    expect(o.plans.find((p) => p.key === 'starter')).toMatchObject({ total: 4, statuses: { ACTIVE: 3, PAST_DUE: 1 } });
    // B14: Free owes nothing, so it is counted without a status ("No plan" would be wrong).
    expect(o.plans.find((p) => p.key === 'free')).toEqual({ key: 'free', name: 'Free', total: 40, statuses: {} });
    expect(o.plans.find((p) => p.key === 'growth')).toMatchObject({ total: 0 });
    expect(o).toMatchObject({ billedThrough: 11, noAccount: { count: 4, planName: 'Free' } });
    const where = db.billingAccount.groupBy.mock.calls.find((c: Row[]) => c[0].by.includes('status'))[0].where;
    expect(where).toMatchObject({ billedByOrgId: null, organization: { deletedAt: null } });
  });

  it('past due, ended, ending soon, refunds and disputes, and payers by size', async () => {
    const o = await billingOverview(NOW);
    expect(o.pastDue).toEqual({ count: 2, orgs: [{ orgId: 'd1', name: 'Late Co', planName: 'Starter', status: 'PAST_DUE', date: '2026-12-20T00:00:00.000Z' }] });
    expect(o.ended).toMatchObject({ count: 5, orgs: [{ orgId: 'e1', name: 'Gone Co', date: '2026-12-01T00:00:00.000Z' }] });
    expect(o.compsEnding).toEqual([{ orgId: 'c1', name: 'Comped Co', planName: 'Growth', compReason: 'SALES_CONTRACT', compedUntil: '2026-12-30T00:00:00.000Z' }]);
    expect(o.moneyEvents).toEqual([
      { eventId: 'evt_r', kind: 'refund', orgId: 'd1', name: 'Late Co', amountUsd: 49, at: NOW.toISOString() },
      { eventId: 'evt_d', kind: 'dispute', orgId: null, name: null, amountUsd: null, at: NOW.toISOString() },
    ]);
    expect(o.payers).toEqual([{ orgId: 'p2', name: 'State Party', members: 9 }, { orgId: 'p1', name: 'County Party', members: 2 }]);
    // The totals behind the capped lists.
    db.billingAccount.count.mockImplementation(async ({ where }: Row) => (where.status === 'COMPED' ? 130 : 0));
    db.billingOverride.count.mockResolvedValue(4);
    expect(await billingOverview(NOW)).toMatchObject({ endingCount: 134, payerCount: 2 });
  });

  it('ended means no paid plan, no arrangement still running and no grace left, for orgs paying for themselves', async () => {
    await billingOverview(NOW);
    const ended = db.billingAccount.count.mock.calls.map((c: Row[]) => c[0].where).find((w: Row) => w.NOT);
    expect(ended).toMatchObject({
      billedByOrgId: null,
      planKey: { not: 'free' }, // B14: Free never had a plan to end
      status: { notIn: ['ACTIVE', 'TRIALING'] },
      NOT: { status: 'COMPED', OR: [{ compedUntil: null }, { compedUntil: { gt: NOW } }] },
      OR: [{ graceEndsAt: null }, { graceEndsAt: { lte: NOW } }],
    });
  });
});

describe('payerUsage', () => {
  it('each organization’s own use this month, grouped in one read, with the pool against the plan', async () => {
    db.organization.findUnique.mockResolvedValue({ id: 'p1', name: 'County Party', deletedAt: null });
    db.organization.findMany.mockResolvedValue([{ id: 'm1', name: 'Ward 1' }, { id: 'm2', name: 'Ward 2' }]);
    db.$queryRaw.mockResolvedValue([{ id: 'm2', runs: BigInt(3), cost: '12.5' }]);
    db.billingUsageCarry.groupBy.mockResolvedValue([{ organizationId: 'm1', _sum: { runs: 1, costUsd: '2' } }]);
    const u = await payerUsage('p1', NOW);
    expect(u).toEqual({
      payer: { orgId: 'p1', name: 'County Party', planName: 'Growth' },
      pool: { runs: 7, spentUsd: 42.5, buildsPerMonth: 50, llmBudgetUsdPerMonth: 500 },
      members: [
        { orgId: 'm2', name: 'Ward 2', runs: 3, spentUsd: 12.5 },
        { orgId: 'm1', name: 'Ward 1', runs: 1, spentUsd: 2 },
      ],
    });
    expect(monthlyUsage).toHaveBeenCalledWith(['p1', 'm1', 'm2'], NOW, 'pool');
    expect(db.$queryRaw.mock.calls[0]).toContainEqual(['m1', 'm2']);
    expect(db.billingUsageCarry.groupBy.mock.calls[0][0].where).toMatchObject({ month: '2026-12', kind: 'site' });
  });

  it('null for an org that is gone', async () => {
    db.organization.findUnique.mockResolvedValue(null);
    expect(await payerUsage('nope', NOW)).toBeNull();
  });
});
