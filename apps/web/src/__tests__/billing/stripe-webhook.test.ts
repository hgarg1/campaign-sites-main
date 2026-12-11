/**
 * @jest-environment node
 *
 * BILL-9 and BILL-12: which Stripe key a deployment uses, and the webhook route: a signature
 * on the raw body, an event from the other mode ignored, 5xx only when Stripe should retry.
 */
import Stripe from 'stripe';

jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
const handleStripeEvent = jest.fn(async (_s: unknown, _e: { id: string }) => 'applied');
jest.mock('@/lib/billing/stripe-sync', () => ({ handleStripeEvent: (s: unknown, e: { id: string }) => handleStripeEvent(s, e) }));

import { readFileSync } from 'fs';
import { join } from 'path';
import { keyMode, returnUrl, STRIPE_EVENTS, stripeKeyStatus, stripeSecretKey, stripeWebhookSecret } from '@/lib/billing/stripe';
import { POST } from '@/app/api/webhooks/stripe/route';

const LIVE = 'sk_live_abc';
const TEST = 'sk_test_abc';
const SANDBOX = 'sk_test_sandbox';

describe('stripeSecretKey', () => {
  it('uses the live key in production', () => {
    expect(stripeSecretKey({ VERCEL_ENV: 'production', STRIPE_SECRET_KEY: LIVE, STRIPE_SANDBOX_CAMPAIGN_SITES_STRIPE_SECRET_KEY: SANDBOX })).toBe(LIVE);
  });

  it('uses the sandbox key elsewhere, and only where the database is not production’s', () => {
    const preview = { VERCEL_ENV: 'preview', STRIPE_SECRET_KEY: LIVE, STRIPE_SANDBOX_CAMPAIGN_SITES_STRIPE_SECRET_KEY: SANDBOX };
    expect(stripeSecretKey(preview)).toBeNull();
    expect(stripeSecretKey({ ...preview, BILLING_TEST_DATABASE: 'true' })).toBe(SANDBOX);
    expect(stripeSecretKey({ STRIPE_SECRET_KEY: TEST, BILLING_TEST_DATABASE: 'true' })).toBe(TEST);
  });

  it('never uses a live key outside production', () => {
    expect(stripeSecretKey({ VERCEL_ENV: 'preview', STRIPE_SECRET_KEY: LIVE, BILLING_TEST_DATABASE: 'true' })).toBeNull();
    expect(stripeSecretKey({ STRIPE_SECRET_KEY: LIVE, BILLING_TEST_DATABASE: 'true' })).toBeNull();
  });

  it('refuses a test key in production unless its database is marked as not production’s', () => {
    expect(stripeSecretKey({ VERCEL_ENV: 'production', STRIPE_SECRET_KEY: TEST })).toBeNull();
  });

  it('refuses what is not a secret key, and nothing at all', () => {
    expect(stripeSecretKey({ VERCEL_ENV: 'production', STRIPE_SECRET_KEY: 'pk_live_abc' })).toBeNull();
    expect(stripeSecretKey({})).toBeNull();
    expect(keyMode('rk_live_x')).toBe('live');
  });

  it('picks the webhook secret for the deployment', () => {
    expect(stripeWebhookSecret({ VERCEL_ENV: 'production', STRIPE_WEBHOOK_SECRET: 'whsec_live', STRIPE_SANDBOX_WEBHOOK_SECRET: 'whsec_sb' })).toBe('whsec_live');
    expect(stripeWebhookSecret({ VERCEL_ENV: 'preview', STRIPE_WEBHOOK_SECRET: 'whsec_live', STRIPE_SANDBOX_WEBHOOK_SECRET: 'whsec_sb' })).toBe('whsec_sb');
    expect(stripeWebhookSecret({ STRIPE_WEBHOOK_SECRET: 'whsec_local' })).toBe('whsec_local');
    expect(stripeWebhookSecret({})).toBeNull();
  });
});

it('says why a deployment has no Stripe', () => {
  expect(stripeKeyStatus({}).problem).toBe('no_key');
  expect(stripeKeyStatus({ STRIPE_SECRET_KEY: 'pk_test_x' }).problem).toBe('not_a_secret_key');
  expect(stripeKeyStatus({ VERCEL_ENV: 'preview', STRIPE_SECRET_KEY: LIVE }).problem).toBe('live_key_outside_production');
  expect(stripeKeyStatus({ STRIPE_SECRET_KEY: TEST }).problem).toBe('test_key_on_production_database');
  expect(stripeKeyStatus({ VERCEL_ENV: 'production', STRIPE_SECRET_KEY: LIVE })).toEqual({ key: LIVE, problem: null });
});

describe('returnUrl: where Stripe sends people back', () => {
  it('is the platform host in production, whatever else is set', () => {
    expect(returnUrl('/x', { VERCEL_ENV: 'production', NEXT_PUBLIC_ORIGIN: 'http://evil.test', VERCEL_URL: 'p.vercel.app' })).toBe('https://campaign-sites.com/x');
  });

  it('is this deployment’s own origin elsewhere', () => {
    expect(returnUrl('/x', { NEXT_PUBLIC_ORIGIN: 'http://localhost:3005' })).toBe('http://localhost:3005/x');
    expect(returnUrl('/x', { VERCEL_ENV: 'preview', VERCEL_URL: 'web-abc.vercel.app' })).toBe('https://web-abc.vercel.app/x');
    expect(returnUrl('/x', {})).toBe('http://localhost:3000/x');
    expect(returnUrl('/x', { PORT: '4000' })).toBe('http://localhost:4000/x');
  });

  it('ignores an origin that is not one', () => {
    expect(returnUrl('/x', { NEXT_PUBLIC_ORIGIN: 'javascript:alert(1)' })).toBe('http://localhost:3000/x');
    expect(returnUrl('/x', { NEXT_PUBLIC_ORIGIN: 'https://a.test/path' })).toBe('http://localhost:3000/x');
  });
});

it('documents every event the webhook handles, for whoever creates an endpoint', () => {
  const doc = readFileSync(join(__dirname, '../../../../../docs/DEVELOPMENT.md'), 'utf8');
  for (const e of STRIPE_EVENTS) expect(doc).toContain(`\`${e}\``);
});

describe('POST /api/webhooks/stripe', () => {
  const SECRET = 'whsec_test_secret';
  const env = { ...process.env };
  const signer = new Stripe('sk_test_signer');

  beforeEach(() => {
    process.env = { ...env, STRIPE_SECRET_KEY: TEST, BILLING_TEST_DATABASE: 'true', STRIPE_WEBHOOK_SECRET: SECRET, VERCEL_ENV: 'development' };
    jest.clearAllMocks();
  });
  afterAll(() => {
    process.env = env;
  });

  const body = (over: Record<string, unknown> = {}) =>
    JSON.stringify({ id: 'evt_1', object: 'event', type: 'customer.subscription.updated', created: 1, livemode: false, data: { object: { id: 'sub_1' } }, ...over });
  const post = (payload: string, signature: string | null = signer.webhooks.generateTestHeaderString({ payload, secret: SECRET })) =>
    POST(new Request('http://localhost/api/webhooks/stripe', { method: 'POST', body: payload, headers: signature ? { 'stripe-signature': signature } : {} }));

  it('applies a correctly signed event', async () => {
    const res = await post(body());
    expect(res.status).toBe(200);
    expect(handleStripeEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'evt_1' }));
  });

  it('refuses a missing or wrong signature, and a body changed after signing', async () => {
    expect((await post(body(), null)).status).toBe(400);
    expect((await post(body(), signer.webhooks.generateTestHeaderString({ payload: body(), secret: 'whsec_other' }))).status).toBe(400);
    const signed = signer.webhooks.generateTestHeaderString({ payload: body(), secret: SECRET });
    expect((await post(body({ type: 'customer.deleted' }), signed)).status).toBe(400);
    expect(handleStripeEvent).not.toHaveBeenCalled();
  });

  it('refuses an old signature (a replay)', async () => {
    const payload = body();
    const old = signer.webhooks.generateTestHeaderString({ payload, secret: SECRET, timestamp: Math.floor(Date.now() / 1000) - 3600 });
    expect((await post(payload, old)).status).toBe(400);
  });

  it('ignores an event from the other mode', async () => {
    const res = await post(body({ livemode: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, ignored: true });
    expect(handleStripeEvent).not.toHaveBeenCalled();
  });

  it('answers 200 for a customer that is not ours, so Stripe stops retrying', async () => {
    handleStripeEvent.mockResolvedValueOnce('unmatched');
    expect((await post(body())).status).toBe(200);
  });

  it('answers 500 when applying fails, so Stripe retries, saying nothing about why', async () => {
    handleStripeEvent.mockRejectedValueOnce(new Error('db down: secret detail'));
    const res = await post(body());
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('secret detail');
  });

  it('answers 503 when this deployment has no Stripe or no signing secret', async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    expect((await post(body())).status).toBe(503);
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    delete process.env.BILLING_TEST_DATABASE;
    expect((await post(body())).status).toBe(503);
  });
});
