/**
 * @jest-environment node
 *
 * BILL-22: the launch switch. Enforcing payment needs the checklist and the admin's confirmation
 * of the dashboard steps; going back never does, but every change must be made from a deployment
 * that owns the database. B14: new organizations always start on Free, so enforcement is the
 * only switch; Legacy is gone (Phase 7).
 */
type Row = Record<string, any>;

const config = new Map<string, unknown>();
const db: Record<string, any> = {
  $executeRaw: jest.fn(async (..._a: unknown[]) => 3),
  systemConfig: {
    findMany: jest.fn(async () => [...config.entries()].map(([key, value]) => ({ key, value }))),
    findUnique: jest.fn(async ({ where }: Row) => (config.has(where.key) ? { key: where.key, value: config.get(where.key) } : null)),
    upsert: jest.fn(async ({ where, update }: Row) => config.set(where.key, update.value)),
    deleteMany: jest.fn(async ({ where }: Row) => ({ count: Number(config.delete(where.key)) })),
  },
  billingAccount: { updateMany: jest.fn(async (_q: Row) => ({ count: 5 })) },
  $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
const PLANS = new Map<string, Row>([
  ['free', { key: 'free', name: 'Free', active: true, selfServe: false, priceUsdMonthly: 0 }],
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
const price = (planKey: string, dollars: number) => ({
  lookup_key: `campaignsites_plan_${planKey}_monthly`, metadata: { planKey }, unit_amount: dollars * 100, currency: 'usd', recurring: { interval: 'month' },
});

beforeEach(() => {
  jest.clearAllMocks();
  config.clear();
  config.set('billing.enforce', false);
  config.set('billing.defaultPlan', 'free');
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
    const r = await setLaunch({ enforce: true, reason: 'Launch', confirmManual: true }, LIVE);
    expect(r).toEqual({ ok: true, changes: { before: { enforce: false }, after: { enforce: true }, reason: 'Launch' } });
    expect(config.get('billing.enforce')).toBe(true);
  });

  it('refuses to enforce with a test key in production, or without the dashboard steps confirmed', async () => {
    const r = await setLaunch({ enforce: true, reason: 'Launch', confirmManual: true }, { ...LIVE, STRIPE_SECRET_KEY: 'sk_test_x' });
    expect(r).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('stripe connected in live mode') });
    expect(await setLaunch({ enforce: true, reason: 'Launch' }, LIVE)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('dashboard') });
    expect(config.get('billing.enforce')).toBe(false);
    expect(db.systemConfig.upsert).not.toHaveBeenCalled();
  });

  it('stopping enforcement never waits for the checklist, but is set from production', async () => {
    config.set('billing.enforce', true);
    const broken = { ...LIVE, STRIPE_SECRET_KEY: undefined, STRIPE_WEBHOOK_SECRET: undefined };
    expect(await setLaunch({ enforce: false, reason: 'Stripe outage' }, broken)).toMatchObject({ ok: true, changes: { before: { enforce: true }, after: { enforce: false } } });
    expect(config.get('billing.enforce')).toBe(false);
    // A preview shares production's database: it changes nothing, even to go back.
    expect(await setLaunch({ enforce: false, reason: 'x' }, { VERCEL_ENV: 'preview' })).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('production') });
  });

  it('B14: there is no default plan to choose; new organizations always start on Free', async () => {
    for (const defaultPlan of ['free', 'starter', 'legacy']) {
      expect(await setLaunch({ defaultPlan, reason: 'x' }, LIVE)).toMatchObject({ ok: false, status: 400, error: expect.stringContaining('always start on Free') });
      expect(await setLaunch({ enforce: true, defaultPlan, reason: 'x', confirmManual: true }, LIVE)).toMatchObject({ ok: false, status: 400 });
    }
    expect(config.get('billing.defaultPlan')).toBe('free');
    expect(config.get('billing.enforce')).toBe(false);
    expect(db.systemConfig.upsert).not.toHaveBeenCalled();
    expect(db.billingAccount.updateMany).not.toHaveBeenCalled();
  });

  it('refuses bad input and a missing reason', async () => {
    for (const body of [{ enforce: 'yes' }, {}]) {
      expect(await setLaunch({ reason: 'x', confirmManual: true, ...body }, LIVE)).toMatchObject({ ok: false, status: 400 });
    }
    expect(await setLaunch({ enforce: true, confirmManual: true }, LIVE)).toMatchObject({ ok: false, status: 400, error: 'A reason is required' });
  });
});
