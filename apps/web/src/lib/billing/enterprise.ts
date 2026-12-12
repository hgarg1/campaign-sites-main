/**
 * BILL-18 (docs/BILLING_PLAN.md, B10): Enterprise at a price our team agrees with the organization.
 *
 * Stripe Managed Payments (B10: Stripe is the seller and handles sales tax) only covers
 * subscriptions bought through Checkout, so an invoiced, net-terms subscription made through the
 * API is not offered. Instead an admin (billing:write) sets the organization's own Enterprise
 * price, monthly or yearly; its owners are told, and an owner pays for it through Checkout on the
 * billing page, like any plan.
 *
 * - The price is on the Enterprise product, excludes tax, and carries `metadata.planKey=enterprise`
 *   (the webhook grants nothing without it) and `metadata.organizationId`: on any other
 *   organization it grants nothing (stripe-sync planOf).
 * - Not for an organization another one pays for (B6), nor one already paying through Stripe
 *   (its price is changed in Stripe, or its subscription ends first): nobody pays twice.
 * - A new price replaces the previous one, which is archived; an open checkout is closed, so the
 *   old price cannot be paid after the change.
 */
import type Stripe from 'stripe';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { notifyOrgAdmins } from '@/lib/org-notices';
import { ensureAccount, hasLiveStripe } from '@/lib/billing/admin';
import { validPayer } from '@/lib/billing/entitlements';
import { BILLING_ACCOUNT_LOCK } from '@/lib/billing/stripe-sync';
import { expireOpenCheckout } from '@/lib/billing/checkout';
import { PRODUCT_TAX_CODE } from '@/lib/billing/stripe-catalog';
import { STRIPE_APP_TAG } from '@/lib/billing/stripe';

export const ENTERPRISE_PLAN = 'enterprise';
export const ENTERPRISE_INTERVALS = ['month', 'year'] as const;
export type EnterpriseInterval = (typeof ENTERPRISE_INTERVALS)[number];
/** A sanity bound, not a policy: a typo of three extra zeros is refused. */
export const MAX_ENTERPRISE_USD = 250_000;

export type EnterpriseResult = { ok: true; changes: Record<string, unknown> } | { ok: false; status: number; error: string };
const fail = (status: number, error: string): EnterpriseResult => ({ ok: false, status, error });

const usd = (cents: number) => `$${(cents / 100).toLocaleString('en-US')}`;
export const intervalLabel = (i: string | null) => (i === 'year' ? 'a year' : 'a month');

/** The Enterprise product in Stripe, made once (the catalogue sync makes only self-serve plans'). */
async function enterpriseProduct(stripe: Stripe): Promise<Stripe.Product> {
  for await (const p of stripe.products.list({ limit: 100 })) {
    if (p.metadata?.planKey !== ENTERPRISE_PLAN || p.metadata?.app !== STRIPE_APP_TAG) continue;
    const taxCode = typeof p.tax_code === 'string' ? p.tax_code : p.tax_code?.id;
    if (!p.active || taxCode !== PRODUCT_TAX_CODE) return stripe.products.update(p.id, { active: true, tax_code: PRODUCT_TAX_CODE });
    return p;
  }
  return stripe.products.create(
    { name: 'CampaignSites Enterprise', tax_code: PRODUCT_TAX_CODE, metadata: { planKey: ENTERPRISE_PLAN, app: STRIPE_APP_TAG } },
    { idempotencyKey: `${STRIPE_APP_TAG}-product-${ENTERPRISE_PLAN}` },
  );
}

/** Archives a price we no longer offer. Best effort: an active stray is still refused at checkout. */
async function archive(stripe: Stripe, priceId: string | null): Promise<void> {
  if (!priceId) return;
  await stripe.prices.update(priceId, { active: false }).catch((e) => logger.warn('Could not archive an Enterprise price', 'billing', { priceId, error: e instanceof Error ? e.message : String(e) }));
}

/** Why the org cannot be offered Enterprise now; null when it can. Reads through `db`. */
async function refusal(organizationId: string, account: Awaited<ReturnType<typeof ensureAccount>>, db: Parameters<typeof validPayer>[2]): Promise<EnterpriseResult | null> {
  if (account.billedByOrgId && (await validPayer(organizationId, account.billedByOrgId, db))) {
    return fail(409, 'An organization above pays for this one, so its plan is the payer’s. Set the price on the payer, or stop billing through it first.');
  }
  if (hasLiveStripe(account)) {
    return fail(409, 'This organization already pays through Stripe. Change its subscription’s price in Stripe, or let it end first.');
  }
  return null;
}

export async function offerEnterprise(stripe: Stripe, organizationId: string, body: Record<string, unknown>): Promise<EnterpriseResult> {
  const amount = body.amountUsd;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > MAX_ENTERPRISE_USD) {
    return fail(400, `The price is a whole number of dollars from 1 to ${MAX_ENTERPRISE_USD.toLocaleString('en-US')}`);
  }
  const interval = body.interval;
  if (!ENTERPRISE_INTERVALS.includes(interval as EnterpriseInterval)) return fail(400, 'Billed every month or every year');
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, deletedAt: true } });
  if (!org) return fail(404, 'Organization not found');
  if (org.deletedAt) return fail(409, 'This organization is deleted');
  const plan = await prisma.billingPlan.findUnique({ where: { key: ENTERPRISE_PLAN }, select: { active: true, name: true } });
  if (!plan?.active) return fail(409, 'The Enterprise plan is retired; make it available on the Billing & Plans page first.');

  const before = await ensureAccount(organizationId);
  const refused = await refusal(organizationId, before, prisma);
  if (refused) return refused;

  const cents = amount * 100;
  const product = await enterpriseProduct(stripe);
  // Keyed on the account's version: a double click makes one price, not two.
  const price = await stripe.prices.create(
    {
      product: product.id,
      currency: 'usd',
      unit_amount: cents,
      recurring: { interval: interval as EnterpriseInterval },
      tax_behavior: 'exclusive',
      nickname: `${org.name.slice(0, 200)} Enterprise`,
      metadata: { planKey: ENTERPRISE_PLAN, organizationId, app: STRIPE_APP_TAG },
    },
    { idempotencyKey: `${STRIPE_APP_TAG}-enterprise-${organizationId}-${cents}-${interval}-${before.updatedAt.getTime()}` },
  );

  const saved = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BILLING_ACCOUNT_LOCK}::int, hashtext(${organizationId}))`;
      const account = await tx.billingAccount.findUniqueOrThrow({ where: { organizationId } });
      // Changed since the read above (a payment, a payer, another admin): checked again, here.
      const again = await refusal(organizationId, account, tx);
      if (again) return again;
      if (account.updatedAt.getTime() !== before.updatedAt.getTime()) return fail(409, 'This organization’s billing just changed. Reload and try again.');
      const previous = account.enterprisePriceId ? { priceId: account.enterprisePriceId, amountCents: account.enterpriseAmountCents, interval: account.enterpriseInterval } : null;
      await tx.billingAccount.update({
        where: { organizationId },
        data: { enterprisePriceId: price.id, enterpriseAmountCents: cents, enterpriseInterval: interval as string },
      });
      return { ok: true as const, changes: { priceId: price.id, amountUsd: amount, interval, previous } };
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
  if (!saved.ok) {
    await archive(stripe, price.id);
    return saved;
  }
  // The price it replaces, as read under the lock (another admin's, set since the first read, included).
  const replaced = (saved.changes.previous as { priceId: string } | null)?.priceId ?? null;
  if (replaced && replaced !== price.id) await archive(stripe, replaced);
  // A checkout opened on the previous price closes: only this price can be paid now.
  await expireOpenCheckout(stripe, organizationId);
  await notifyOrgAdmins({
    type: 'BILLING_NOTICE',
    organizationId,
    key: `billing:enterprise_offer:${price.id}`,
    title: `Your ${plan.name} plan is ready`,
    body: `Our team set up the ${plan.name} plan for ${org.name} at ${usd(cents)} ${intervalLabel(interval as string)}, plus any applicable tax. An owner can start it under Plans and billing.`,
    actionPath: `/tenant/${organizationId}/settings/billing`,
    actionText: 'Open Plans and billing',
    data: { organizationId, priceId: price.id },
    roles: ['OWNER'],
  }).catch((e) => logger.warn('Could not tell the owners about their Enterprise price', 'billing', { organizationId, error: e instanceof Error ? e.message : String(e) }));
  return saved;
}

export async function withdrawEnterprise(stripe: Stripe, organizationId: string): Promise<EnterpriseResult> {
  const account = await prisma.billingAccount.findUnique({ where: { organizationId } });
  if (!account?.enterprisePriceId) return fail(404, 'No Enterprise price is set for this organization');
  const previous = { priceId: account.enterprisePriceId, amountCents: account.enterpriseAmountCents, interval: account.enterpriseInterval };
  // Under the account lock, as checkout is: a checkout either saw the price before this (its session
  // is saved, and expired below) or sees it gone.
  const count = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BILLING_ACCOUNT_LOCK}::int, hashtext(${organizationId}))`;
      const r = await tx.billingAccount.updateMany({
        where: { organizationId, enterprisePriceId: previous.priceId },
        data: { enterprisePriceId: null, enterpriseAmountCents: null, enterpriseInterval: null },
      });
      return r.count;
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
  if (count !== 1) return fail(409, 'This organization’s billing just changed. Reload and try again.');
  // An org already subscribed on it keeps paying it: archiving a price never touches a subscription.
  await archive(stripe, previous.priceId);
  await expireOpenCheckout(stripe, organizationId);
  return { ok: true, changes: { previous } };
}

/**
 * The org's Enterprise price for checkout: ours, active, for this org, at the amount and interval
 * recorded. Null when none is set or Stripe's differs (refused, never charged).
 */
export async function offeredPrice(
  stripe: Stripe,
  account: { organizationId: string; enterprisePriceId: string | null; enterpriseAmountCents: number | null; enterpriseInterval: string | null },
): Promise<Stripe.Price | null> {
  if (!account.enterprisePriceId) return null;
  const price = await stripe.prices.retrieve(account.enterprisePriceId).catch(() => null);
  const fits =
    !!price && price.active && price.metadata?.planKey === ENTERPRISE_PLAN && price.metadata?.organizationId === account.organizationId &&
    price.currency === 'usd' && price.unit_amount === account.enterpriseAmountCents && price.recurring?.interval === account.enterpriseInterval &&
    (price.recurring?.interval_count ?? 1) === 1;
  if (!fits) {
    logger.error('An organization’s Enterprise price in Stripe does not match what was set', 'billing', { organizationId: account.organizationId, priceId: account.enterprisePriceId });
    return null;
  }
  return price;
}
