/**
 * BILL-9: the Stripe client and the names our Stripe objects are found by.
 *
 * Two Marketplace resources (installed 2026-12-10): the live account sets STRIPE_SECRET_KEY
 * in Production; the sandbox sets STRIPE_SANDBOX_CAMPAIGN_SITES_STRIPE_SECRET_KEY in Preview and
 * Production. Production uses the live key; everything else the sandbox key (or, locally,
 * whatever .env.local gives). A live key is never used outside production.
 *
 * Preview and local development share production's database, so a test key is refused
 * unless BILLING_TEST_DATABASE=true says this deployment's database is not production's:
 * a sandbox checkout would otherwise change a real organization's plan. Without a key,
 * checkout and the portal answer 503 and nothing else changes (entitlements never call
 * Stripe). The SDK pins the API version.
 *
 * Products and prices are found by our names, never by ids kept in code: each self-serve
 * plan's monthly price carries the lookup key `campaignsites_plan_<key>_monthly` and
 * `metadata.planKey`, and the portal configuration carries `metadata.app`.
 */
import Stripe from 'stripe';
import { logger } from '@/lib/logger';
import { platformDomain } from '@/lib/site-address';

let client: Stripe | null = null;
let clientKey: string | null = null;

type Env = Record<string, string | undefined>;
const isProduction = (env: Env) => env.VERCEL_ENV === 'production';

/** test or live, from the key itself. */
export const keyMode = (key: string): 'live' | 'test' | null =>
  /^(sk|rk)_live_/.test(key) ? 'live' : /^(sk|rk)_test_/.test(key) ? 'test' : null;

/** Why this deployment has no Stripe, for the admin page; null when it has. */
export type StripeKeyProblem = 'no_key' | 'not_a_secret_key' | 'live_key_outside_production' | 'test_key_on_production_database';

/** The key this deployment would use, and why it may not. */
export function stripeKeyStatus(env: Env = process.env): { key: string | null; problem: StripeKeyProblem | null } {
  const key = isProduction(env) ? env.STRIPE_SECRET_KEY : env.STRIPE_SANDBOX_CAMPAIGN_SITES_STRIPE_SECRET_KEY || env.STRIPE_SECRET_KEY;
  if (!key) return { key: null, problem: 'no_key' };
  const mode = keyMode(key);
  if (!mode) return { key: null, problem: 'not_a_secret_key' };
  if (mode === 'live' && !isProduction(env)) return { key: null, problem: 'live_key_outside_production' };
  if (mode === 'test' && env.BILLING_TEST_DATABASE !== 'true') return { key: null, problem: 'test_key_on_production_database' };
  return { key, problem: null };
}

/** The secret key for this deployment: live in production, the sandbox anywhere else. */
export function stripeSecretKey(env: Env = process.env): string | null {
  const { key, problem } = stripeKeyStatus(env);
  if (problem === 'live_key_outside_production') {
    logger.error('A live Stripe key outside production was refused', 'billing', { vercelEnv: env.VERCEL_ENV ?? 'local' });
  } else if (problem === 'test_key_on_production_database') {
    logger.warn('A test Stripe key was not used: set BILLING_TEST_DATABASE=true only where the database is not production’s', 'billing', { vercelEnv: env.VERCEL_ENV ?? 'local' });
  }
  return key;
}

/** The webhook signing secret: the live endpoint's in production, the sandbox's (or stripe listen's) elsewhere. */
export function stripeWebhookSecret(env: Env = process.env): string | null {
  return (isProduction(env) ? env.STRIPE_WEBHOOK_SECRET : env.STRIPE_SANDBOX_WEBHOOK_SECRET || env.STRIPE_WEBHOOK_SECRET) || null;
}

/** The Stripe client, or null when Stripe is not connected. */
export function stripeClient(): Stripe | null {
  const key = stripeSecretKey();
  if (!key) return null;
  if (!client || clientKey !== key) {
    client = new Stripe(key, { maxNetworkRetries: 2, timeout: 20_000, appInfo: { name: 'CampaignSites' } });
    clientKey = key;
  }
  return client;
}

export const STRIPE_APP_TAG = 'campaignsites';

/** The lookup key of a plan's monthly price (moved to a new price when the amount changes). */
export const priceLookupKey = (planKey: string) => `${STRIPE_APP_TAG}_plan_${planKey}_monthly`;

/** An absolute URL on the platform's public host (the portal's privacy and terms links). */
export const appUrl = (path: string) => `https://${platformDomain()}${path}`;

/**
 * Where Stripe sends people back to (checkout and the portal): this deployment's own origin,
 * never one a request names. Production is the platform host; elsewhere NEXT_PUBLIC_ORIGIN
 * (as passkeys use), else the preview's VERCEL_URL, else the local dev server.
 */
export function returnUrl(path: string, env: Env = process.env): string {
  if (isProduction(env)) return appUrl(path);
  const configured = env.NEXT_PUBLIC_ORIGIN && /^https?:\/\/[^/?#]+$/.test(env.NEXT_PUBLIC_ORIGIN) ? env.NEXT_PUBLIC_ORIGIN : null;
  const origin = configured ?? (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : `http://localhost:${env.PORT || 3000}`);
  return `${origin}${path}`;
}

/** Where the webhook lives (its endpoint is made in each Stripe account's dashboard). */
export const WEBHOOK_PATH = '/api/webhooks/stripe';

/** The events the webhook handles (BILLING_PLAN.md "Stripe"). */
export const STRIPE_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
  'charge.refunded',
  'charge.dispute.created',
  'customer.deleted',
] as const satisfies readonly Stripe.WebhookEndpointCreateParams.EnabledEvent[];

/** A subscription in one of these is over; anything else is live (paying or trying to). */
export const ENDED_SUBSCRIPTION = new Set<string>(['canceled', 'incomplete_expired']);

/** The id of an expandable field, whether Stripe gave the id or the object. */
export function idOf(v: string | { id: string } | null | undefined): string | null {
  if (!v) return null;
  return typeof v === 'string' ? v : v.id;
}

let portalCache: { id: string; at: number } | null = null;

/** Our portal configuration (made by the catalogue script), cached for ten minutes. */
export async function portalConfigurationId(stripe: Stripe): Promise<string | null> {
  if (portalCache && Date.now() - portalCache.at < 10 * 60_000) return portalCache.id;
  for await (const c of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
    if (c.metadata?.app === STRIPE_APP_TAG) {
      portalCache = { id: c.id, at: Date.now() };
      return c.id;
    }
  }
  return null;
}

/** For tests. */
export function resetStripeCaches(): void {
  client = null;
  clientKey = null;
  portalCache = null;
}
