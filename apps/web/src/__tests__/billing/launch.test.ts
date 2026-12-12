/**
 * @jest-environment node
 *
 * BILL-22: the launch switch. Going live (payment enforced, or new organizations starting on a
 * paid plan) needs the checklist and the admin's confirmation of the dashboard steps; going back
 * never does, but every change must be made from a deployment that owns the database. Leaving
 * Legacy first gives each organization without an account a Legacy plan ending in 60 days.
 */
type Row = Record<string, any>;

const config = new Map<string, unknown>();
const db: Record<string, any> = {
  $executeRaw: jest.fn(async (..._a: unknown[]) => 3),
  systemConfig: {
    findMany: jest.fn(async () => [...config.entries()].map(([key, value]) => ({ key, value }))),
    upsert: jest.fn(async ({ where, update }: Row) => config.set(where.key, update.value)),
    deleteMany: jest.fn(async ({ where }: Row) => ({ count: Number(config.delete(where.key)) })),
  },
  billingAccount: { updateMany: jest.fn(async (_q: Row) => ({ count: 5 })) },
  $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
const PLANS = new Map<string, Row>([
  ['legacy', { key: 'legacy', name: 'Legacy', active: true, selfServe: false, priceUsdMonthly: null }],
  ['starter', { key: 'starter', name: 'Starter', active: true, selfServe: true, priceUsdMonthly: 99 }],
  ['growth', { key: 'growth', name: 'Growth', active: true, selfServe: true, priceUsdMonthly: 299 }],
  ['enterprise', { key: 'enterprise', name: 'Enterprise', active: true, selfServe: false, priceUsdMonthly: null }],
]);
jest.mock('@/lib/billing/entitlements', () => ({
  ...jest.requireActual('@/lib/billing/entitlements'),
  billingPlans: jest.fn(async () => PLANS),
}));
const prices: Row[] = [];
let portal: string | null = 'bpc_1';
const stripe = { prices: { list: jest.fn(async () => ({ data: prices })) } };
jest.mock('@/lib/billing/stripe', () => ({
  ...jest.requireActual('@/lib/billing/stripe'),
  stripeClient: () => stripe,
  portalConfigurationId: jest.fn(async () => portal),
}));

import { launchChecklist, setLaunch } from '@/lib/billing/launch';

const LIVE = { VERCEL_ENV: 'production', STRIPE_SECRET_KEY: 'sk_live_abc', STRIPE_WEBHOOK_SECRET: 'whsec_live' };
const NOW = new Date('2026-12-12T10:00:00Z');
const price = (planKey: string, dollars: number) => ({
  lookup_key: `campaignsites_plan_${planKey}_monthly`, metadata: { planKey }, unit_amount: dollars * 100, currency: 'usd', recurring: { interval: 'month' },
});

beforeEach(() => {
  jest.clearAllMocks();
  config.clear();
  config.set('billing.enforce', false);
  config.set('billing.defaultPlan', 'legacy');
  prices.length = 0;
  prices.push(price('starter', 99), price('growth', 299));
  portal = 'bpc_1';
});

describe('launchChecklist', () => {
  it('passes in production with live Stripe, the webhook secret and a synced catalogue', async () => {
    expect((await launchChecklist(LIVE)).every((c) => c.ok)).toBe(true);
  });

  it('fails on a deployment sharing production’s database, a test key in production, no webhook secret, or a catalogue out of step', async () => {
    const failing = async (env: Row) => (await launchChecklist(env)).filter((c) => !c.ok).map((c) => c.key);
    expect(await failing({ ...LIVE, VERCEL_ENV: 'preview', STRIPE_SANDBOX_CAMPAIGN_SITES_STRIPE_SECRET_KEY: 'sk_test_x', BILLING_TEST_DATABASE: undefined })).toContain('database');
    expect(await failing({ ...LIVE, STRIPE_SECRET_KEY: 'sk_test_x' })).toContain('stripe_live');
    expect(await failing({ ...LIVE, STRIPE_WEBHOOK_SECRET: undefined })).toEqual(['webhook']);
    prices.pop();
    expect((await launchChecklist(LIVE)).find((c) => c.key === 'catalog')).toMatchObject({ ok: false, detail: expect.stringContaining('Growth') });
    portal = null;
    expect((await launchChecklist(LIVE)).find((c) => c.key === 'catalog')!.detail).toContain('the customer portal');
  });

  it('a preview with its own database may use a test key', async () => {
    const env = { VERCEL_ENV: 'preview', STRIPE_SANDBOX_CAMPAIGN_SITES_STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_SANDBOX_WEBHOOK_SECRET: 'whsec_t', BILLING_TEST_DATABASE: 'true' };
    expect((await launchChecklist(env)).every((c) => c.ok)).toBe(true);
  });
});

describe('setLaunch', () => {
  it('enforces payment once ready and confirmed', async () => {
    const r = await setLaunch({ enforce: true, reason: 'Launch', confirmManual: true }, NOW, LIVE);
    expect(r).toMatchObject({ ok: true, changes: { before: { enforce: false, defaultPlan: 'legacy' }, after: { enforce: true, defaultPlan: 'legacy' }, legacyGiven: 0 } });
    expect(config.get('billing.enforce')).toBe(true);
  });

  it('refuses to go live with a test key in production, or without the dashboard steps confirmed', async () => {
    const r = await setLaunch({ enforce: true, reason: 'Launch', confirmManual: true }, NOW, { ...LIVE, STRIPE_SECRET_KEY: 'sk_test_x' });
    expect(r).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('stripe connected in live mode') });
    expect(await setLaunch({ enforce: true, reason: 'Launch' }, NOW, LIVE)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('dashboard') });
    expect(await setLaunch({ defaultPlan: 'starter', reason: 'Launch' }, NOW, LIVE)).toMatchObject({ ok: false, status: 409 });
    expect(config.get('billing.enforce')).toBe(false);
    expect(db.systemConfig.upsert).not.toHaveBeenCalled();
  });

  it('stopping enforcement and going back to Legacy never wait for the checklist, but are set from production', async () => {
    config.set('billing.enforce', true);
    config.set('billing.defaultPlan', 'starter');
    const broken = { ...LIVE, STRIPE_SECRET_KEY: undefined, STRIPE_WEBHOOK_SECRET: undefined };
    expect(await setLaunch({ enforce: false, defaultPlan: 'legacy', reason: 'Stripe outage' }, NOW, broken)).toMatchObject({ ok: true });
    expect(config.get('billing.enforce')).toBe(false);
    expect(config.get('billing.defaultPlan')).toBe('legacy');
    // A preview shares production's database: it changes nothing, even to go back.
    expect(await setLaunch({ enforce: false, reason: 'x' }, NOW, { VERCEL_ENV: 'preview' })).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('production') });
  });

  it('leaving Legacy gives each organization without an account Legacy until 60 days from now, first', async () => {
    // 3 under the lock; then 1 created while the switch was being made, caught once it is seen.
    db.$executeRaw.mockResolvedValueOnce(1).mockResolvedValueOnce(3).mockResolvedValueOnce(1);
    const r = await setLaunch({ defaultPlan: 'starter', reason: 'Launch', confirmManual: true }, NOW, LIVE);
    expect(r).toMatchObject({ ok: true, changes: { legacyGiven: 4, legacyUntil: '2027-02-10T23:59:59.999Z', after: { defaultPlan: 'starter' } } });
    const inserts = db.$executeRaw.mock.calls.filter((c: unknown[]) => (c[0] as string[]).join('?').includes('INSERT INTO "billing_accounts"'));
    expect(inserts).toHaveLength(2);
    expect(db.$executeRaw.mock.invocationCallOrder[db.$executeRaw.mock.calls.indexOf(inserts[1])]).toBeGreaterThan(db.systemConfig.upsert.mock.invocationCallOrder.at(-1)!);
    const insert = db.$executeRaw.mock.calls.find((c: unknown[]) => String((c[0] as string[]).join('?')).includes('INSERT INTO "billing_accounts"'));
    expect(insert).toBeDefined();
    const sql = (insert[0] as string[]).join('?');
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('"deletedAt" IS NULL');
    expect(sql).toContain('ON CONFLICT ("organizationId") DO NOTHING');
    expect(insert).toContainEqual(new Date('2027-02-10T23:59:59.999Z'));
    // Under one lock, before the default changes.
    const order = db.$executeRaw.mock.invocationCallOrder[db.$executeRaw.mock.calls.indexOf(insert)];
    expect(order).toBeLessThan(db.systemConfig.upsert.mock.invocationCallOrder[0]);
    // Moving between paid plans gives nothing more, and makes no second pass.
    db.$executeRaw.mockClear();
    expect(await setLaunch({ defaultPlan: 'growth', reason: 'x', confirmManual: true }, NOW, LIVE)).toMatchObject({ ok: true, changes: { legacyGiven: 0 } });
  });

  it('going back to Legacy takes away the end date leaving it gave, and only that one', async () => {
    await setLaunch({ defaultPlan: 'starter', reason: 'Launch', confirmManual: true }, NOW, LIVE);
    expect(config.get('billing.launchLegacyUntil')).toBe('2027-02-10T23:59:59.999Z');
    const r = await setLaunch({ defaultPlan: 'legacy', reason: 'Too soon' }, new Date('2027-03-01T00:00:00Z'), LIVE);
    expect(r).toMatchObject({ ok: true, changes: { legacyRestored: 5, legacyGiven: 0 } });
    // Ended already included; a bought plan or a date our team changed since is left alone.
    expect(db.billingAccount.updateMany).toHaveBeenCalledWith({
      where: { status: 'COMPED', compReason: 'LEGACY', compedUntil: new Date('2027-02-10T23:59:59.999Z'), stripeSubscriptionId: null },
      data: { compedUntil: null },
    });
    expect(config.has('billing.launchLegacyUntil')).toBe(false);
    // Moving between paid plans, or going back with nothing given, restores nothing.
    db.billingAccount.updateMany.mockClear();
    config.set('billing.defaultPlan', 'starter');
    expect(await setLaunch({ defaultPlan: 'legacy', reason: 'x' }, NOW, LIVE)).toMatchObject({ ok: true, changes: { legacyRestored: 0 } });
    expect(db.billingAccount.updateMany).not.toHaveBeenCalled();
  });

  it('new organizations start on Legacy or on a plan they can buy online; bad input is refused', async () => {
    for (const body of [{ defaultPlan: 'enterprise' }, { defaultPlan: 'nope' }, { enforce: 'yes' }, {}]) {
      expect(await setLaunch({ reason: 'x', confirmManual: true, ...body }, NOW, LIVE)).toMatchObject({ ok: false, status: 400 });
    }
    expect(await setLaunch({ enforce: true, confirmManual: true }, NOW, LIVE)).toMatchObject({ ok: false, status: 400, error: 'A reason is required' });
  });
});
