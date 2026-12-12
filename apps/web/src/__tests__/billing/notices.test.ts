/**
 * @jest-environment node
 *
 * BILL-15 (B4, B9): what owners are told about their plan, when, and that each notice goes once.
 */
type Row = Record<string, any>;
const NOW = new Date('2026-12-11T12:00:00Z');
const DAY = 86_400_000;
const at = (days: number) => new Date(NOW.getTime() + days * DAY);

const db = {
  organization: { findUnique: jest.fn(), findMany: jest.fn() },
  billingPlan: { findUnique: jest.fn() },
  notification: { findMany: jest.fn(async (_q: Record<string, unknown>): Promise<Array<{ orgId: string }>> => []) },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
const notifyOrgAdmins = jest.fn(async (_n: Row) => ({ sent: true, emailed: 1 }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: (n: Row) => notifyOrgAdmins(n) }));

import { noticeStage, noticeText, sendPlanNotices } from '@/lib/billing/notices';

const account = (over: Row = {}) => ({
  organizationId: 'o1', planKey: 'growth', status: 'ACTIVE', compReason: null, compedUntil: null, graceEndsAt: null, stripeSubscriptionId: 'sub_1', ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  db.organization.findUnique.mockResolvedValue({ name: 'Smith for Senate', deletedAt: null });
  db.billingPlan.findUnique.mockResolvedValue({ name: 'Growth' });
  db.organization.findMany.mockResolvedValue([]);
  db.notification.findMany.mockResolvedValue([]);
});

describe('noticeStage', () => {
  it('a paying account in good standing has nothing to tell', () => {
    expect(noticeStage(account() as never, NOW)).toBeNull();
  });

  it.each([
    [13, 'grace_start'],
    [7, 'grace_7'],
    [3, 'grace_7'],
    [1, 'grace_1'],
    [0.2, 'grace_1'],
  ])('a grace with %s days left is at %s', (days, stage) => {
    expect(noticeStage(account({ status: 'PAST_DUE', graceEndsAt: at(days) }) as never, NOW)).toEqual({ stage, about: at(days) });
  });

  it('an unpaid plan whose grace ended is told it has ended, for three days only', () => {
    expect(noticeStage(account({ status: 'UNPAID', graceEndsAt: at(-1) }) as never, NOW)).toEqual({ stage: 'ended', about: at(-1) });
    expect(noticeStage(account({ status: 'UNPAID', graceEndsAt: at(-4) }) as never, NOW)).toBeNull();
  });

  it('a grace that ends with nothing ended (no plan of its own, never paid) is not told it ended', () => {
    expect(noticeStage(account({ status: 'NONE', stripeSubscriptionId: null, graceEndsAt: at(-1) }) as never, NOW)).toBeNull();
  });

  it.each([
    [20, null],
    [14, 'comp_14'],
    [5, 'comp_14'],
    [3, 'comp_3'],
    [-1, 'comp_ended'],
    [-4, null],
  ])('a comp ending in %s days is at %s', (days, stage) => {
    const got = noticeStage(account({ status: 'COMPED', compReason: 'SALES_CONTRACT', compedUntil: at(days), stripeSubscriptionId: null }) as never, NOW);
    expect(got).toEqual(stage ? { stage, about: at(days) } : null);
  });

  it.each([
    [90, null],
    [61, 'legacy_ending'],
    [60, 'legacy_ending'],
    [20, 'legacy_ending'],
    [14, 'comp_14'],
    [3, 'comp_3'],
  ])('BILL-22: Legacy given an end date, %s days ahead, is at %s', (days, stage) => {
    const got = noticeStage(account({ status: 'COMPED', compReason: 'LEGACY', compedUntil: at(days), stripeSubscriptionId: null }) as never, NOW);
    expect(got).toEqual(stage ? { stage, about: at(days) } : null);
    // Only Legacy is told 60 days ahead: an arranged plan starts at 14.
    if (stage === 'legacy_ending') expect(noticeStage(account({ status: 'COMPED', compReason: 'SALES_CONTRACT', compedUntil: at(days), stripeSubscriptionId: null }) as never, NOW)).toBeNull();
  });

  it('Legacy ending says nothing changes before the date, and what the owner can do', () => {
    const t = noticeText('legacy_ending', { orgName: 'Ward 9', planName: 'Legacy', about: at(60), overdue: false, arranged: false, via: null });
    expect(t.title).toBe(`Ward 9’s Legacy plan ends on February 9, 2027`);
    expect(t.body).toContain('Nothing changes before then.');
    expect(t.body).toContain('Under Plans and billing, you can choose a plan');
    expect(noticeText('legacy_ending', { orgName: 'Ward 9', planName: 'Legacy', about: at(60), overdue: false, arranged: false, via: 'County Party' }).body).toContain('County Party, which pays for Ward 9');
  });

  it('a comp without an end date is never told about', () => {
    expect(noticeStage(account({ status: 'COMPED', compReason: 'LEGACY', stripeSubscriptionId: null }) as never, NOW)).toBeNull();
  });

  it('a comp past its date with a grace running (the payer above stopped paying) is told as a grace', () => {
    const a = account({ status: 'COMPED', compReason: 'SALES_CONTRACT', compedUntil: at(-1), graceEndsAt: at(5), stripeSubscriptionId: null });
    expect(noticeStage(a as never, NOW)).toEqual({ stage: 'grace_7', about: at(5) });
  });
});

describe('noticeText', () => {
  const ctx = { orgName: 'Smith for Senate', planName: 'Growth', about: new Date('2026-12-25T00:00:00Z'), overdue: true, arranged: false, via: null };

  it('a failed payment says until when everything works and what the owner can do', () => {
    const t = noticeText('grace_start', ctx);
    expect(t.title).toBe('A payment for Smith for Senate failed');
    expect(t.body).toContain('Everything keeps working until December 25, 2026');
    expect(t.body).toContain('Under Plans and billing, you can pay the open invoice or change the card.');
  });

  it('a grace without a failed payment (its payer stopped paying) asks for a plan, not a payment', () => {
    const t = noticeText('grace_1', { ...ctx, overdue: false });
    expect(t.title).toBe('Smith for Senate’s plan ends on December 25, 2026');
    expect(t.body).toContain('has no plan of its own after December 25, 2026');
    expect(t.body).not.toContain('invoice');
  });

  it('an ended plan says live sites keep working', () => {
    expect(noticeText('ended', ctx).body).toContain('Live sites, domains and forms keep working.');
  });

  it('a comp our team arranged says to talk to the contact; Legacy does not', () => {
    const arranged = noticeText('comp_14', { ...ctx, overdue: false, arranged: true }).body;
    expect(arranged).toContain('our team set up');
    // The page offers no plans while an arranged one runs: only after its date.
    expect(arranged).toContain('After December 25, 2026, you can choose a plan under Plans and billing.');
    expect(arranged).not.toContain('Under Plans and billing, you can choose');
    expect(noticeText('comp_14', { ...ctx, overdue: false, arranged: false }).body).not.toContain('our team');
  });

  it('an org paid for by another hears about the payer’s plan and who can act on it', () => {
    const t = noticeText('grace_7', { ...ctx, orgName: 'Ward 3', planName: 'Enterprise', via: 'County Party' });
    expect(t.title).toBe('County Party’s plan needs attention');
    expect(t.body).toContain('County Party, which pays for Ward 3');
    expect(t.body).toContain('An owner of County Party can sort it out');
  });
});

describe('sendPlanNotices', () => {
  it('tells the owners once per stage and date, with a link to the billing page', async () => {
    const a = account({ status: 'PAST_DUE', graceEndsAt: at(13) });
    expect(await sendPlanNotices(a as never, NOW)).toBe(1);
    expect(notifyOrgAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'BILLING_NOTICE',
        organizationId: 'o1',
        key: `billing:grace_start:o1:${at(13).toISOString()}`,
        actionPath: '/tenant/o1/settings/billing',
        roles: ['OWNER'],
      }),
    );
  });

  it('tells the owners of each org it pays for too, in their own words and to their own page, up to the limit', async () => {
    db.organization.findMany.mockResolvedValue([{ id: 'w1', name: 'Ward 1' }, { id: 'w2', name: 'Ward 2' }, { id: 'w3', name: 'Ward 3' }]);
    const a = account({ status: 'PAST_DUE', graceEndsAt: at(5) });
    expect(await sendPlanNotices(a as never, NOW, { members: ['w1', 'w2', 'w3'], limit: 3 })).toBe(3);
    const calls = notifyOrgAdmins.mock.calls.map((c) => c[0]);
    expect(calls.map((c) => c.organizationId)).toEqual(['o1', 'w1', 'w2']);
    expect(calls[1]).toMatchObject({ actionPath: '/tenant/w1/settings/billing', key: `billing:grace_7:o1:${at(5).toISOString()}` });
    expect(calls[1].body).toContain('Smith for Senate, which pays for Ward 1');
  });

  it('members told already are found in one read and not looked up again', async () => {
    db.notification.findMany.mockResolvedValue([{ orgId: 'w1' }]);
    const a = account({ status: 'PAST_DUE', graceEndsAt: at(5) });
    await sendPlanNotices(a as never, NOW, { members: ['w1', 'w2'] });
    expect(db.notification.findMany.mock.calls[0][0]).toMatchObject({
      where: { type: 'BILLING_NOTICE', orgId: { in: ['w1', 'w2'] }, data: { path: ['noticeKey'], equals: `billing:grace_7:o1:${at(5).toISOString()}` } },
    });
    expect(db.organization.findMany.mock.calls[0][0].where.id).toEqual({ in: ['w2'] });
  });

  it('nothing to tell, or a deleted org: nobody hears', async () => {
    expect(await sendPlanNotices(account() as never, NOW)).toBe(0);
    db.organization.findUnique.mockResolvedValue({ name: 'Gone', deletedAt: NOW });
    expect(await sendPlanNotices(account({ status: 'PAST_DUE', graceEndsAt: at(5) }) as never, NOW)).toBe(0);
    expect(notifyOrgAdmins).not.toHaveBeenCalled();
  });

  it('never throws: a failure is logged', async () => {
    notifyOrgAdmins.mockRejectedValueOnce(new Error('db down'));
    await expect(sendPlanNotices(account({ status: 'PAST_DUE', graceEndsAt: at(5) }) as never, NOW)).resolves.toBe(0);
  });
});
