/**
 * BILL-10: Stripe's products, prices and customer portal, made from `billing_plans`.
 * Run by `pnpm --filter @campaignsites/web billing:sync-catalog`; safe to run again.
 *
 * - One product per self-serve plan (`metadata.planKey`), one active monthly USD price per
 *   product with our lookup key. A changed amount makes a new price that takes the lookup key;
 *   the old one is archived, and subscribers on it keep it until they change plan.
 * - Prices exclude tax (`tax_behavior: exclusive`), as /pricing says.
 * - The portal: card, invoices, billing details; switching only between our prices; a
 *   cheaper plan and a cancellation take effect at the period end (B5).
 * The webhook endpoint is made in each account's dashboard (its signing secret goes into Vercel).
 */
import type Stripe from 'stripe';
import { FREE_PLAN, type PlanInfo } from '@/lib/billing/entitlements';
import { appUrl, priceLookupKey, STRIPE_APP_TAG } from '@/lib/billing/stripe';

export interface CatalogReport {
  plans: { planKey: string; productId: string; priceId: string; created: string[] }[];
  portal: { id: string; created: boolean };
}

/** The plans Stripe sells: active, self-serve, priced above nothing, never Free (B14). */
export function sellablePlans(plans: Iterable<PlanInfo>): PlanInfo[] {
  return [...plans].filter((p) => p.active && p.selfServe && p.key !== FREE_PLAN && !!p.priceUsdMonthly);
}

/**
 * Stripe's tax code for what we sell: software as a service bought by an organization (a
 * campaign or party), not a person. Stripe Tax and Managed Payments need it on each product.
 */
export const PRODUCT_TAX_CODE = 'txcd_10103001';

async function productFor(stripe: Stripe, plan: PlanInfo, created: string[]): Promise<Stripe.Product> {
  const name = `CampaignSites ${plan.name}`;
  for await (const p of stripe.products.list({ limit: 100 })) {
    if (p.metadata?.planKey !== plan.key) continue;
    const taxCode = typeof p.tax_code === 'string' ? p.tax_code : p.tax_code?.id;
    if (p.name !== name || !p.active || taxCode !== PRODUCT_TAX_CODE) return stripe.products.update(p.id, { name, active: true, tax_code: PRODUCT_TAX_CODE });
    return p;
  }
  created.push('product');
  return stripe.products.create(
    { name, tax_code: PRODUCT_TAX_CODE, metadata: { planKey: plan.key, app: STRIPE_APP_TAG } },
    { idempotencyKey: `${STRIPE_APP_TAG}-product-${plan.key}` },
  );
}

async function priceFor(stripe: Stripe, plan: PlanInfo, product: Stripe.Product, created: string[]): Promise<Stripe.Price> {
  const lookupKey = priceLookupKey(plan.key);
  const amount = (plan.priceUsdMonthly as number) * 100;
  const [current] = (await stripe.prices.list({ lookup_keys: [lookupKey], limit: 1 })).data;
  const fits = (p: Stripe.Price) =>
    p.active && p.unit_amount === amount && p.currency === 'usd' && p.recurring?.interval === 'month' && p.recurring.interval_count === 1 &&
    p.product === product.id && p.metadata?.planKey === plan.key && p.tax_behavior === 'exclusive';
  if (current && fits(current)) return current;
  created.push('price');
  const price = await stripe.prices.create({
    product: product.id,
    currency: 'usd',
    unit_amount: amount,
    recurring: { interval: 'month' },
    tax_behavior: 'exclusive',
    lookup_key: lookupKey,
    transfer_lookup_key: true,
    metadata: { planKey: plan.key, app: STRIPE_APP_TAG },
  });
  if (current?.active) await stripe.prices.update(current.id, { active: false });
  return price;
}

async function syncPortal(stripe: Stripe, products: { product: string; prices: string[] }[]): Promise<{ id: string; created: boolean }> {
  const features: Stripe.BillingPortal.ConfigurationCreateParams.Features = {
    customer_update: { enabled: true, allowed_updates: ['email', 'address', 'name', 'tax_id'] },
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: 'at_period_end', proration_behavior: 'none' },
    subscription_update: {
      enabled: true,
      default_allowed_updates: ['price'],
      // B5 (decided 2026-12-11): an upgrade's difference is charged at once, not on the next invoice.
      proration_behavior: 'always_invoice',
      products,
      // B5: an upgrade applies at once; a cheaper plan waits for the period end.
      schedule_at_period_end: { conditions: [{ type: 'decreasing_item_amount' }] },
    },
  };
  const business_profile = { privacy_policy_url: appUrl('/privacy'), terms_of_service_url: appUrl('/terms') };
  for await (const c of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
    if (c.metadata?.app !== STRIPE_APP_TAG) continue;
    await stripe.billingPortal.configurations.update(c.id, { features, business_profile });
    return { id: c.id, created: false };
  }
  const made = await stripe.billingPortal.configurations.create({ features, business_profile, metadata: { app: STRIPE_APP_TAG } });
  return { id: made.id, created: true };
}

export async function syncCatalog(stripe: Stripe, plans: Iterable<PlanInfo>): Promise<CatalogReport> {
  const report: CatalogReport = { plans: [], portal: { id: '', created: false } };
  const portalProducts: { product: string; prices: string[] }[] = [];
  for (const plan of sellablePlans(plans)) {
    const created: string[] = [];
    const product = await productFor(stripe, plan, created);
    const price = await priceFor(stripe, plan, product, created);
    report.plans.push({ planKey: plan.key, productId: product.id, priceId: price.id, created });
    portalProducts.push({ product: product.id, prices: [price.id] });
  }
  report.portal = await syncPortal(stripe, portalProducts);
  return report;
}
