/**
 * @jest-environment node
 *
 * BILL-5: what the plan's limits count, and how much of the account each viewer
 * sees (B7: plan and standing details for OWNER/ADMIN, never another org's account).
 */
import { fakeEntitlements } from './helpers';

const db = {
  website: { count: jest.fn(async () => 2) },
  $queryRaw: jest.fn(),
  siteAsset: { aggregate: jest.fn(async () => ({ _sum: { sizeBytes: 1024 } })) },
  buildJob: { count: jest.fn(async () => 3), aggregate: jest.fn(async () => ({ _sum: { costUsd: 4 } })) },
  // Deleted sites ("site") carry 2 runs and $1.50; orgs that left the pool ("member") 10 runs and $40.
  billingUsageCarry: {
    aggregate: jest.fn(async ({ where }: { where: { kind: string | { in: string[] } } }) =>
      where.kind === 'site' ? { _sum: { runs: 2, costUsd: 1.5 } } : { _sum: { runs: 12, costUsd: 41.5 } },
    ),
  },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/billing/entitlements', () => ({ entitlements: jest.fn() }));

import { customDomainsUsed, planUsage } from '@/lib/billing/plan-usage';

const AT = new Date('2026-12-31T00:00:00Z');

beforeEach(() => {
  jest.clearAllMocks();
  db.$queryRaw.mockResolvedValue([{ n: 0 }]);
});

describe('custom domains used', () => {
  // The same count the BILL-7 gate takes under its lock (lib/billing/gates); the SQL itself is
  // run against Postgres in the migration replay check.
  it('counts an apex and its www once, and nothing being removed or retired', async () => {
    db.$queryRaw.mockResolvedValue([{ n: 3 }]);
    expect(await customDomainsUsed('o1')).toBe(3);
    const [strings, ...values] = db.$queryRaw.mock.calls[0] as unknown as [string[], ...unknown[]];
    const sql = strings.join('$');
    expect(sql).toContain(`d."status" NOT IN ('RETIRED', 'REMOVING')`);
    expect(sql).toContain(`COALESCE(d."verification"->>'redirectTo', '') = ''`);
    expect(values).toEqual(['o1']);
  });
});

describe('plan usage', () => {
  const own = fakeEntitlements({
    organizationId: 'o1',
    payerOrgId: 'o1',
    status: 'COMPED',
    compedUntil: AT,
    plan: { key: 'growth', name: 'Growth', priceUsdMonthly: 299, selfServe: true },
  });

  it("counts this month's builds and spend with what deleted sites used", async () => {
    const u = await planUsage('o1', 'member', own);
    expect(u.used).toEqual({ sites: 2, customDomains: 0, storageBytes: 1024, buildsPerMonth: 5, llmBudgetUsdPerMonth: 5.5 });
  });

  it('an owner or admin sees the account and price; a member sees the plan name and standing only', async () => {
    const manager = await planUsage('o1', 'manager', own);
    expect(manager.plan).toEqual({ key: 'growth', name: 'Growth', priceUsdMonthly: 299 });
    expect(manager.account).toMatchObject({ status: 'COMPED', compedUntil: AT.toISOString() });
    const member = await planUsage('o1', 'member', own);
    expect(member.plan).toEqual({ key: 'growth', name: 'Growth', priceUsdMonthly: null });
    expect(member.account).toBeNull();
    expect(member.standing).toBe('good');
  });

  it("never shows a payer's account to the org it pays for, whatever the role; an admin sees it", async () => {
    const through = fakeEntitlements({
      organizationId: 'o1',
      payerOrgId: 'party',
      status: 'PAST_DUE',
      standing: 'grace',
      graceEndsAt: AT,
      pool: { orgIds: ['party', 'o1', 'o2'], members: 3, buildsPerMonth: 200, llmBudgetUsdPerMonth: 2000 },
    });
    const owner = await planUsage('o1', 'manager', through);
    expect(owner).toMatchObject({ billedThrough: true, standing: 'grace', account: null });
    expect(owner.pool).toMatchObject({ orgCount: 3, buildsPerMonth: 200 });
    // B6: the pool counts the months of orgs that left it; the org's own figures do not.
    expect(owner.pool!.runs - owner.used.buildsPerMonth).toBe(10);
    expect(owner.pool!.spentUsd - owner.used.llmBudgetUsdPerMonth!).toBeCloseTo(40);
    expect(JSON.stringify(owner)).not.toContain('PAST_DUE');
    expect((await planUsage('o1', 'admin', through)).account).toMatchObject({ status: 'PAST_DUE', graceEndsAt: AT.toISOString() });
  });
});
