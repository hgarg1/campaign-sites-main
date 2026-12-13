/**
 * @jest-environment node
 *
 * BILL-15, BILL-16, BILL-19, B11: the hourly billing sweep (lib/billing/lifecycle) and the CRM
 * pause (lib/billing/crm-pause), with the database, Stripe and the notices faked.
 */
type Row = Record<string, any>;
const NOW = new Date('2026-12-11T12:00:00Z');
const DAY = 86_400_000;
const at = (days: number) => new Date(NOW.getTime() + days * DAY);

const db = {
  $queryRaw: jest.fn(async (..._a: unknown[]): Promise<Row[]> => []),
  billingAccount: { findMany: jest.fn(async (_q: Row): Promise<Row[]> => []), findUnique: jest.fn(async (_q: Row): Promise<Row | null> => null), update: jest.fn(), updateMany: jest.fn(async (_q: Row) => ({ count: 1 })) },
  contributionEvent: { updateMany: jest.fn(async (_q: Row) => ({ count: 0 })) },
  organization: { findUnique: jest.fn(async (_q: Row): Promise<Row | null> => ({ name: 'County Party' })) },
  systemConfig: { findUnique: jest.fn(async (_q: Row): Promise<Row | null> => null), upsert: jest.fn(async (_q: Row) => ({})) },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
const notifyOrgAdmins = jest.fn(async (_n: Row) => ({ sent: true, emailed: 0 }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: (n: Row) => notifyOrgAdmins(n) }));
const writeAuditLog = jest.fn(async (_p: Row) => undefined);
jest.mock('@/app/api/tenant/auth-utils', () => ({ writeAuditLog: (p: Row) => writeAuditLog(p) }));
const ent = { crmSync: new Map<string, boolean>(), payer: new Map<string, string>() };
const validPayer = jest.fn(async (_o: string, _p: string) => false);
const poolMembers = jest.fn(async (_p: string, _n: Date) => ({ live: [] as string[], deleted: [] as string[] }));
jest.mock('@/lib/billing/entitlements', () => ({
  ...jest.requireActual('@/lib/billing/entitlements'),
  entitlements: jest.fn(async (id: string) => ({ payerOrgId: ent.payer.get(id) ?? id, features: { crmSync: ent.crmSync.get(id) ?? false } })),
  validPayer: (o: string, p: string) => validPayer(o, p),
  poolMembers: (p: string, n: Date) => poolMembers(p, n),
}));
const endInvalidLink = jest.fn(async (_o: string, _p: string, _n: Date) => true);
jest.mock('@/lib/billing/links', () => ({ endInvalidLink: (o: string, p: string, n: Date) => endInvalidLink(o, p, n) }));
const sendPlanNotices = jest.fn(async (_a: Row, _n: Date, _o: Row) => 1);
jest.mock('@/lib/billing/notices', () => ({ ...jest.requireActual('@/lib/billing/notices'), sendPlanNotices: (a: Row, n: Date, o: Row) => sendPlanNotices(a, n, o) }));
const ensureAccount = jest.fn(async (_o: string) => ({}));
jest.mock('@/lib/billing/admin', () => ({ ensureAccount: (o: string) => ensureAccount(o) }));
let stripe: Row | null = null;
jest.mock('@/lib/billing/stripe', () => ({ stripeClient: () => stripe }));
const syncSubscription = jest.fn(async (..._a: unknown[]) => 'applied');
jest.mock('@/lib/billing/stripe-sync', () => ({ syncSubscription: (...a: unknown[]) => syncSubscription(...a) }));
const startContributionSync = jest.fn(async (_o: string) => true);
const notifyAdmins = jest.fn(async (_n: Row) => undefined);
jest.mock('@/lib/notifications', () => ({ notifyAdmins: (n: Row) => notifyAdmins(n) }));
jest.mock('@/lib/ancestry', () => ({ getDescendantIds: jest.fn(async () => ['w1', 'w2']) }));
jest.mock('@/lib/contribution-sync', () => ({ startContributionSync: (o: string) => startContributionSync(o) }));

import {
  cancelAtPeriodEnd,
  checkCrmSync,
  closeOrgSubscription,
  reopenClosedSubscriptions,
  reopenSubscription,
  closeSubscriptionsOfClosedOrgs,
  repairPayerLinks,
  resyncStaleSubscriptions,
  sendDueNotices,
  sweepBilling,
} from '@/lib/billing/lifecycle';
import { CRM_KEEP_DAYS, crmPausesAt, crmSyncPaused } from '@/lib/billing/crm-pause';

const subs = {
  retrieve: jest.fn(async (id: string): Promise<Row> => ({ id, status: 'active', cancel_at_period_end: false, schedule: null })),
  update: jest.fn(async (id: string, _p: Row) => ({ id })),
};
const schedules = {
  release: jest.fn(async (id: string) => ({ id })),
  retrieve: jest.fn(async (id: string): Promise<Row> => ({ id, current_phase: { end_date: 2000 }, phases: [{ start_date: 1000, items: [{ price: 'price_growth' }] }, { start_date: 2000, items: [{ price: 'price_starter' }] }] })),
  create: jest.fn(async (_p: Row): Promise<Row> => ({ id: 'sub_sched_2', phases: [{ start_date: 1000, end_date: 2000 }] })),
  update: jest.fn(async (id: string, _p: Row) => ({ id })),
};

beforeEach(() => {
  jest.clearAllMocks();
  ent.crmSync = new Map();
  ent.payer = new Map();
  stripe = { subscriptions: subs, subscriptionSchedules: schedules };
  db.$queryRaw.mockResolvedValue([]);
  db.billingAccount.findMany.mockResolvedValue([]);
  db.billingAccount.findUnique.mockResolvedValue(null);
  db.billingAccount.updateMany.mockResolvedValue({ count: 1 });
  db.contributionEvent.updateMany.mockResolvedValue({ count: 0 });
  db.systemConfig.findUnique.mockResolvedValue(null);
  validPayer.mockResolvedValue(false);
  endInvalidLink.mockResolvedValue(true);
  subs.retrieve.mockImplementation(async (id: string) => ({ id, status: 'active', cancel_at_period_end: false, schedule: null }));
});

describe('notices (BILL-15)', () => {
  const acct = (over: Row = {}) => ({
    organizationId: 'o1', planKey: 'growth', status: 'PAST_DUE', compReason: null, compedUntil: null, graceEndsAt: at(5), stripeSubscriptionId: 'sub_1', billedByOrgId: null, ...over,
  });

  it('tells each account in a notice window, with the orgs it pays for', async () => {
    db.billingAccount.findMany.mockResolvedValue([acct(), acct({ organizationId: 'o2', status: 'ACTIVE', graceEndsAt: null })]);
    poolMembers.mockResolvedValue({ live: ['w1'], deleted: ['gone'] });
    expect(await sendDueNotices(NOW)).toEqual({ told: 1, accounts: 1 });
    expect(sendPlanNotices).toHaveBeenCalledTimes(1);
    expect(sendPlanNotices.mock.calls[0][0]).toMatchObject({ organizationId: 'o1' });
    expect(sendPlanNotices.mock.calls[0][2]).toMatchObject({ members: ['w1'] });
    // Only live orgs, never deleted ones; the query leaves deleted orgs out.
    expect(db.billingAccount.findMany.mock.calls[0][0].where.organization).toEqual({ deletedAt: null });
    // A comp is in the window 14 days ahead; nothing is told 61 days ahead since Legacy was removed (Phase 7).
    expect(db.billingAccount.findMany.mock.calls[0][0].where.OR).toEqual([
      { graceEndsAt: { gt: expect.any(Date) } },
      { status: 'COMPED', compedUntil: { gt: expect.any(Date), lte: new Date(NOW.getTime() + 14 * 86_400_000) } },
    ]);
  });

  it('an org a valid payer pays for is not told about its own grace (the payer’s applies)', async () => {
    db.billingAccount.findMany.mockResolvedValue([acct({ billedByOrgId: 'p1' })]);
    validPayer.mockResolvedValue(true);
    expect(await sendDueNotices(NOW)).toEqual({ told: 0, accounts: 0 });
    expect(sendPlanNotices).not.toHaveBeenCalled();
  });
});

describe('payer links', () => {
  it('ends each link the query finds broken, checked again by endInvalidLink, and counts failures', async () => {
    db.$queryRaw.mockResolvedValue([
      { organizationId: 'w1', billedByOrgId: 'p1' },
      { organizationId: 'w2', billedByOrgId: 'p1' },
      { organizationId: 'w3', billedByOrgId: 'p1' },
    ]);
    endInvalidLink.mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('lock timeout'));
    expect(await repairPayerLinks(NOW)).toEqual({ ended: 1, failed: 1 });
    expect(endInvalidLink).toHaveBeenCalledWith('w1', 'p1', NOW);
  });

  it('the query keeps a deleted org’s link (its month counts against the pool) and checks every way a link breaks', async () => {
    await repairPayerLinks(NOW);
    const sql = (db.$queryRaw.mock.calls[0][0] as unknown as string[]).join('?');
    expect(sql).toContain('o."deletedAt" IS NULL');
    expect(sql).toContain('p."deletedAt" IS NOT NULL');
    expect(sql).toContain('pa."billedByOrgId" IS NOT NULL');
    expect(sql).toContain('NOT EXISTS');
  });
});

describe('closed organizations (BILL-19)', () => {
  it('cancels at the period end, releasing a scheduled downgrade first, and records it', async () => {
    subs.retrieve.mockResolvedValue({ id: 'sub_1', status: 'active', cancel_at_period_end: false, schedule: 'sub_sched_1' });
    expect(await cancelAtPeriodEnd(stripe as never, { organizationId: 'o1', stripeSubscriptionId: 'sub_1' }, 'organization deleted')).toBe(true);
    expect(schedules.release).toHaveBeenCalledWith('sub_sched_1');
    expect(subs.update).toHaveBeenCalledWith('sub_1', { cancel_at_period_end: true, metadata: { closedReason: 'organization deleted', closedPendingPrice: 'price_starter', closedAt: expect.any(String) } });
    expect(schedules.release.mock.invocationCallOrder[0]).toBeLessThan(subs.update.mock.invocationCallOrder[0]);
    expect(db.billingAccount.updateMany).toHaveBeenCalledWith({ where: { organizationId: 'o1', stripeSubscriptionId: 'sub_1' }, data: { cancelAtPeriodEnd: true, pendingPlanKey: null } });
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'o1', action: 'billing.close' }));
  });

  it('one deleted in Stripe’s dashboard charges nothing more: recorded as ending, so it is not asked again', async () => {
    subs.retrieve.mockRejectedValueOnce(Object.assign(new Error('No such subscription'), { code: 'resource_missing' }));
    expect(await cancelAtPeriodEnd(stripe as never, { organizationId: 'o1', stripeSubscriptionId: 'sub_1' }, 'x')).toBe(false);
    expect(db.billingAccount.updateMany).toHaveBeenCalledWith({ where: { organizationId: 'o1', stripeSubscriptionId: 'sub_1' }, data: { cancelAtPeriodEnd: true, pendingPlanKey: null } });
    subs.retrieve.mockRejectedValueOnce(new Error('stripe down'));
    await expect(cancelAtPeriodEnd(stripe as never, { organizationId: 'o1', stripeSubscriptionId: 'sub_1' }, 'x')).rejects.toThrow('stripe down');
  });

  it('one already ending is only marked here; one already ended is left alone', async () => {
    subs.retrieve.mockResolvedValueOnce({ id: 'sub_1', status: 'active', cancel_at_period_end: true, schedule: null });
    expect(await cancelAtPeriodEnd(stripe as never, { organizationId: 'o1', stripeSubscriptionId: 'sub_1' }, 'x')).toBe(true);
    expect(subs.update).not.toHaveBeenCalled();
    subs.retrieve.mockResolvedValueOnce({ id: 'sub_1', status: 'canceled', cancel_at_period_end: false, schedule: null });
    expect(await cancelAtPeriodEnd(stripe as never, { organizationId: 'o1', stripeSubscriptionId: 'sub_1' }, 'x')).toBe(false);
    expect(subs.update).not.toHaveBeenCalled();
  });

  it('the sweep finds orgs deleted, deactivated, or under a deactivated one, and keeps going past a failure', async () => {
    db.billingAccount.findMany.mockResolvedValue([
      { organizationId: 'o1', stripeSubscriptionId: 'sub_1', organization: { deletedAt: NOW } },
      { organizationId: 'o2', stripeSubscriptionId: 'sub_2', organization: { deletedAt: null } },
    ]);
    subs.update.mockRejectedValueOnce(new Error('stripe down'));
    expect(await closeSubscriptionsOfClosedOrgs(NOW)).toEqual({ cancelled: 1, failed: 1 });
    const where = db.billingAccount.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ stripeSubscriptionId: { not: null }, cancelAtPeriodEnd: false });
    // The least recently touched first, and the one that failed goes to the back.
    expect(db.billingAccount.findMany.mock.calls[0][0].orderBy).toEqual({ updatedAt: 'asc' });
    expect(db.billingAccount.updateMany).toHaveBeenCalledWith({ where: { organizationId: 'o1' }, data: { updatedAt: NOW } });
    expect(JSON.stringify(where.organization)).toContain('DEACTIVATED');
    expect(JSON.stringify(where.organization)).toContain('ancestors');
    expect(subs.update.mock.calls[1][1]).toMatchObject({ metadata: { closedReason: 'organization deactivated' } });
  });

  it('without Stripe configured it cancels nothing and says how many wait', async () => {
    db.billingAccount.findMany.mockResolvedValue([{ organizationId: 'o1', stripeSubscriptionId: 'sub_1', organization: { deletedAt: NOW } }]);
    stripe = null;
    expect(await closeSubscriptionsOfClosedOrgs(NOW)).toEqual({ cancelled: 0, failed: 0, skipped: 1 });
  });

  it('closeOrgSubscription right after a delete never throws, and skips what cannot charge', async () => {
    db.billingAccount.findUnique.mockResolvedValueOnce({ organizationId: 'o1', stripeSubscriptionId: 'sub_1', status: 'CANCELED', cancelAtPeriodEnd: false });
    await closeOrgSubscription('o1', 'organization deleted');
    expect(subs.retrieve).not.toHaveBeenCalled();
    db.billingAccount.findUnique.mockResolvedValueOnce({ organizationId: 'o1', stripeSubscriptionId: 'sub_1', status: 'ACTIVE', cancelAtPeriodEnd: false });
    subs.retrieve.mockRejectedValueOnce(new Error('stripe down'));
    await expect(closeOrgSubscription('o1', 'organization deleted')).resolves.toBeUndefined();
  });
});

describe('reactivation (BILL-19)', () => {
  const closedSub = (over: Row = {}) => ({
    id: 'sub_1', status: 'active', cancel_at_period_end: true, schedule: null,
    canceled_at: 1_765_400_010,
    metadata: { closedReason: 'organization deactivated', closedPendingPrice: 'price_starter', closedAt: '1765400000' },
    items: { data: [{ price: { id: 'price_growth' }, quantity: 1 }] }, ...over,
  });

  it('renews what a deactivation set to end, and schedules the owner’s downgrade again', async () => {
    subs.retrieve.mockResolvedValueOnce(closedSub());
    expect(await reopenSubscription(stripe as never, { organizationId: 'o1', stripeSubscriptionId: 'sub_1' })).toBe(true);
    expect(subs.update).toHaveBeenCalledWith('sub_1', { cancel_at_period_end: false, metadata: { closedReason: '', closedPendingPrice: '', closedAt: '' } });
    expect(db.billingAccount.updateMany).toHaveBeenCalledWith({ where: { organizationId: 'o1', stripeSubscriptionId: 'sub_1' }, data: { cancelAtPeriodEnd: false } });
    expect(schedules.create).toHaveBeenCalledWith({ from_subscription: 'sub_1' });
    expect(schedules.update.mock.calls[0][1]).toEqual({
      end_behavior: 'release',
      proration_behavior: 'none',
      phases: [
        { items: [{ price: 'price_growth', quantity: 1 }], start_date: 1000, end_date: 2000 },
        { items: [{ price: 'price_starter', quantity: 1 }], duration: { interval: 'month', interval_count: 1 } },
      ],
    });
  });

  it('renewed but the downgrade refused: admins are told it was renewed, not that it still ends', async () => {
    subs.retrieve.mockResolvedValueOnce(closedSub());
    schedules.update.mockRejectedValueOnce(new Error('price archived'));
    expect(await reopenSubscription(stripe as never, { organizationId: 'o1', stripeSubscriptionId: 'sub_1' })).toBe(true);
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ title: 'A reactivated organization’s downgrade was not scheduled again', data: { organizationId: 'o1', subscriptionId: 'sub_1', price: 'price_starter' } }));
  });

  it('leaves alone one the owner cancelled, one deleted for good, and one already ended', async () => {
    subs.retrieve.mockResolvedValueOnce(closedSub({ metadata: {} }));
    expect(await reopenSubscription(stripe as never, { organizationId: 'o1', stripeSubscriptionId: 'sub_1' })).toBe(false);
    subs.retrieve.mockResolvedValueOnce(closedSub({ metadata: { closedReason: 'organization deleted' } }));
    expect(await reopenSubscription(stripe as never, { organizationId: 'o1', stripeSubscriptionId: 'sub_1' })).toBe(false);
    // The owner renewed, then cancelled again later: their cancellation stays.
    subs.retrieve.mockResolvedValueOnce(closedSub({ canceled_at: 1_765_400_000 + 3600 }));
    expect(await reopenSubscription(stripe as never, { organizationId: 'o1', stripeSubscriptionId: 'sub_1' })).toBe(false);
    subs.retrieve.mockResolvedValueOnce(closedSub({ status: 'canceled' }));
    expect(await reopenSubscription(stripe as never, { organizationId: 'o1', stripeSubscriptionId: 'sub_1' })).toBe(false);
    expect(subs.update).not.toHaveBeenCalled();
  });

  it('the org and those below it still not under a deactivated one; a failure is told to the admins', async () => {
    db.billingAccount.findMany.mockResolvedValue([{ organizationId: 'o1', stripeSubscriptionId: 'sub_1', organization: { name: 'County Party' } }, { organizationId: 'w1', stripeSubscriptionId: 'sub_2', organization: { name: 'Ward 1' } }]);
    subs.retrieve.mockResolvedValueOnce(closedSub({ metadata: { closedReason: 'organization deactivated', closedAt: '1765400000' } })).mockRejectedValueOnce(new Error('stripe down'));
    expect(await reopenClosedSubscriptions('o1')).toBe(1);
    const where = db.billingAccount.findMany.mock.calls[0][0].where;
    expect(where.organizationId).toEqual({ in: ['o1', 'w1', 'w2'] });
    expect(JSON.stringify(where.organization)).toContain('DEACTIVATED');
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ type: 'BILLING_ALERT', data: { organizationId: 'w1', subscriptionId: 'sub_2' } }));
  });
});

describe('stale subscriptions (BILL-16)', () => {
  it('reads each again as the webhook would, without an event, and counts failures', async () => {
    db.$queryRaw.mockResolvedValue([{ stripeSubscriptionId: 'sub_1', organizationId: 'o1' }, { stripeSubscriptionId: 'sub_2', organizationId: 'o2' }]);
    syncSubscription.mockResolvedValueOnce('applied').mockRejectedValueOnce(new Error('stripe down'));
    expect(await resyncStaleSubscriptions(NOW)).toEqual({ synced: 1, failed: 1 });
    expect(syncSubscription).toHaveBeenCalledWith(stripe, 'sub_1', { now: NOW });
    const sql = (db.$queryRaw.mock.calls[0][0] as unknown as string[]).join('?');
    expect(sql).toContain('"stripeSyncedAt" < "currentPeriodEnd"');
    // Each waits its turn after a try, read again or not: tried at most every six hours.
    expect(sql).toContain('ORDER BY "updatedAt"');
    expect(db.$queryRaw.mock.calls[0]).toContainEqual(new Date(NOW.getTime() - 6 * 3_600_000));
    expect(db.billingAccount.updateMany).toHaveBeenCalledWith({ where: { organizationId: 'o1' }, data: { updatedAt: NOW } });
    expect(db.billingAccount.updateMany).toHaveBeenCalledWith({ where: { organizationId: 'o2' }, data: { updatedAt: NOW } });
  });
});

describe('CRM sync after the plan stops including it (B11)', () => {
  const orgs = (...ids: string[]) => db.$queryRaw.mockResolvedValue(ids.map((id) => ({ id })));
  const marked = (lostAt: Date | null) => db.billingAccount.findUnique.mockResolvedValue({ crmSyncLostAt: lostAt });
  const stage = () => notifyOrgAdmins.mock.calls.map((c) => c[0].data.stage);

  it('marks the day the plan stopped including it and tells owners and admins when it pauses', async () => {
    orgs('o1');
    marked(null);
    expect(await checkCrmSync(NOW)).toMatchObject({ marked: 1, told: 1 });
    expect(ensureAccount).toHaveBeenCalledWith('o1');
    expect(db.billingAccount.updateMany).toHaveBeenCalledWith({ where: { organizationId: 'o1', crmSyncLostAt: null }, data: { crmSyncLostAt: NOW } });
    const n = notifyOrgAdmins.mock.calls[0][0];
    expect(n).toMatchObject({ type: 'BILLING_NOTICE', key: `billing:crm_lost:o1:${NOW.toISOString()}` });
    expect(n.roles).toBeUndefined();
    expect(n.body).toContain('until January 10, 2027');
  });

  it('a week before the pause, and at it, says so; in between, nothing', async () => {
    orgs('o1');
    marked(at(-10));
    await checkCrmSync(NOW);
    expect(stage()).toEqual([]);
    marked(at(-(CRM_KEEP_DAYS - 7)));
    await checkCrmSync(NOW);
    marked(at(-CRM_KEEP_DAYS - 1));
    await checkCrmSync(NOW);
    expect(stage()).toEqual(['crm_soon', 'crm_paused']);
  });

  it('an org paid for by another is told whose plan it is', async () => {
    orgs('o1');
    marked(null);
    ent.payer.set('o1', 'p1');
    await checkCrmSync(NOW);
    expect(notifyOrgAdmins.mock.calls[0][0].body).toMatch(/^The plan of County Party, which pays for your organization, no longer includes/);
  });

  it('when the plan includes it again, the mark goes and held contributions are sent', async () => {
    orgs('o1');
    ent.crmSync.set('o1', true);
    marked(at(-40));
    db.contributionEvent.updateMany.mockResolvedValue({ count: 3 });
    expect(await checkCrmSync(NOW)).toMatchObject({ cleared: 1, resumed: 3 });
    expect(db.billingAccount.update).toHaveBeenCalledWith({ where: { organizationId: 'o1' }, data: { crmSyncLostAt: null } });
    expect(db.contributionEvent.updateMany).toHaveBeenCalledWith({
      where: { organizationId: 'o1', syncStatus: 'paused' },
      data: { syncStatus: 'pending', syncError: null, nextAttemptAt: null, lockedUntil: null },
    });
    expect(startContributionSync).toHaveBeenCalledWith('o1');
  });

  it('every marked org each run, and the rest in turns: the cursor carries on, and starts over at the end', async () => {
    const page = Array.from({ length: 200 }, (_, i) => ({ id: `o${String(i).padStart(3, '0')}` }));
    ent.crmSync = new Map(page.map((r) => [r.id, true]));
    ent.crmSync.set('m1', true);
    db.$queryRaw.mockResolvedValueOnce([{ id: 'm1' }]).mockResolvedValueOnce(page);
    db.systemConfig.findUnique.mockResolvedValueOnce({ value: { after: 'n00' } });
    await checkCrmSync(NOW);
    // The page started after the cursor, and the cursor moved to its last id.
    expect(db.$queryRaw.mock.calls[1]).toContain('n00');
    expect(db.systemConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { value: { after: 'o199' } } }));
    // A short page: the next run starts from the beginning.
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'o5' }]);
    await checkCrmSync(NOW);
    expect(db.systemConfig.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: { value: { after: '' } } }));
  });

  it('an org whose plan includes it, never marked, is left alone', async () => {
    orgs('o1');
    ent.crmSync.set('o1', true);
    marked(null);
    expect(await checkCrmSync(NOW)).toEqual({ marked: 0, cleared: 0, resumed: 0, told: 0 });
    expect(db.billingAccount.update).not.toHaveBeenCalled();
  });

  it('crmSyncPaused: only past the 30 days, and only while the plan still lacks it (read afresh)', async () => {
    expect(crmPausesAt(null)).toBeNull();
    marked(null);
    expect(await crmSyncPaused('o1', NOW)).toBe(false);
    marked(at(-29));
    expect(await crmSyncPaused('o1', NOW)).toBe(false);
    marked(at(-31));
    expect(await crmSyncPaused('o1', NOW)).toBe(true);
    ent.crmSync.set('o1', true);
    db.contributionEvent.updateMany.mockResolvedValue({ count: 2 });
    expect(await crmSyncPaused('o1', NOW)).toBe(false);
    // Held ones go out now, ahead of new ones, without waiting for the sweep.
    expect(db.contributionEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'o1', syncStatus: 'paused' } }));
    expect(startContributionSync).toHaveBeenCalledWith('o1');
  });
});

describe('sweepBilling', () => {
  it('runs every part, and one that fails is reported without stopping the rest', async () => {
    db.$queryRaw.mockRejectedValueOnce(new Error('db down'));
    const report = await sweepBilling(NOW);
    expect(report.links_error).toBe(1);
    expect(report).toMatchObject({ closed_cancelled: 0, stale_synced: 0, notices_told: 0, crm_marked: 0 });
  });
});
