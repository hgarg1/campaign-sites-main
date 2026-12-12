/**
 * BILL-11: starting a subscription (hosted Checkout) and managing one (the customer portal).
 *
 * Checkout, under the org's account lock:
 * - only a plan that is active and self-serve, priced from Stripe by our lookup key (the
 *   client sends a plan key, never a price), and only if that price still matches the plan;
 *   or Enterprise at the price our team set for this org (BILL-18, lib/billing/enterprise), which
 *   is itself the arrangement, so a plan our team arranged does not stop it;
 * - never for an org billed through a payer (B6), nor one whose plan our team arranged (a
 *   comp other than Legacy), so nobody pays twice;
 * - an org whose customer already has a subscription that has not ended goes to the portal;
 * - the org's customer is made first (metadata.organizationId, an idempotency key per org and
 *   account version) and saved before the transaction and any session;
 * - the org's previous open session is expired; if it was just completed, the second owner
 *   goes to the portal instead of a second subscription;
 * - the session carries the org in client_reference_id and both metadata, collects the
 *   billing address, and adds tax automatically once Stripe Tax is set up in the account.
 */
import type Stripe from 'stripe';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { ensureAccount } from '@/lib/billing/admin';
import { validPayer } from '@/lib/billing/entitlements';
import { BILLING_ACCOUNT_LOCK } from '@/lib/billing/stripe-sync';
import { ENDED_SUBSCRIPTION, idOf, portalConfigurationId, priceLookupKey, returnUrl, STRIPE_APP_TAG } from '@/lib/billing/stripe';
import { ENTERPRISE_PLAN, offeredPrice } from '@/lib/billing/enterprise';

export type BillingRedirect =
  | { ok: true; url: string; kind: 'checkout' | 'portal' }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string): BillingRedirect => ({ ok: false, status, error });

/** B7: only an OWNER by direct membership starts or changes a subscription. */
export const OWNER_ONLY = 'Only an owner of your organization can change the plan or payment details.';

export const billingPagePath = (orgId: string) => `/tenant/${orgId}/settings/billing`;

let taxCache: { on: boolean; at: number } | null = null;

/** Whether Stripe Tax can calculate tax for this account (a head office address is set). */
async function automaticTax(stripe: Stripe): Promise<boolean> {
  if (taxCache && Date.now() - taxCache.at < 10 * 60_000) return taxCache.on;
  let on = false;
  try {
    on = (await stripe.tax.settings.retrieve()).status === 'active';
  } catch (e) {
    logger.warn('Could not read Stripe Tax settings; checkout goes without automatic tax', 'billing', { error: e instanceof Error ? e.message : String(e) });
  }
  if (!on) logger.warn('Stripe Tax is not active: checkout collects no tax until it is set up', 'billing');
  taxCache = { on, at: Date.now() };
  return on;
}

/** The plan's current Stripe price, checked against our plan. Null when the catalogue is out of step. */
async function priceForPlan(stripe: Stripe, planKey: string, priceUsdMonthly: number): Promise<Stripe.Price | null> {
  const [price] = (await stripe.prices.list({ lookup_keys: [priceLookupKey(planKey)], active: true, limit: 1 })).data;
  const fits =
    price && price.metadata?.planKey === planKey && price.unit_amount === priceUsdMonthly * 100 && price.currency === 'usd' &&
    price.recurring?.interval === 'month' && price.recurring.interval_count === 1;
  if (!fits) {
    logger.error('The Stripe catalogue does not match billing_plans; run billing:sync-catalog', 'billing', { planKey, priceId: price?.id });
    return null;
  }
  return price;
}

const NO_PORTAL = 'The billing portal isn’t set up yet. Try again later, or contact our team.';

/**
 * A portal session with our configuration only: Stripe's default one could offer plans we no
 * longer sell. Null when ours is missing (the catalogue has not been synced).
 */
async function portalUrl(stripe: Stripe, customerId: string, orgId: string, flow?: Stripe.BillingPortal.SessionCreateParams.FlowData): Promise<string | null> {
  const configuration = await portalConfigurationId(stripe);
  if (!configuration) {
    logger.error('No customer portal configuration of ours in Stripe; sync the plans', 'billing');
    return null;
  }
  const params = { customer: customerId, return_url: returnUrl(billingPagePath(orgId)), configuration };
  if (flow) {
    try {
      return (await stripe.billingPortal.sessions.create({ ...params, flow_data: flow })).url;
    } catch (e) {
      // A switch Stripe will not confirm directly (a pending change, say): the portal's home page still lets them.
      logger.warn('Could not open the portal on the plan switch; opening its home page', 'billing', { orgId, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return (await stripe.billingPortal.sessions.create(params)).url;
}

const toPortal = async (stripe: Stripe, customerId: string, orgId: string, flow?: Stripe.BillingPortal.SessionCreateParams.FlowData): Promise<BillingRedirect> => {
  const url = await portalUrl(stripe, customerId, orgId, flow);
  return url ? { ok: true, kind: 'portal', url } : fail(503, NO_PORTAL);
};

/**
 * The customer's subscription the portal can manage: not ended, and not `incomplete` (a first
 * payment that never went through, which the portal cannot finish: a new checkout replaces it,
 * and Stripe expires it within a day).
 */
async function liveSubscription(stripe: Stripe, customerId: string): Promise<Stripe.Subscription | null> {
  for await (const s of stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })) {
    if (!ENDED_SUBSCRIPTION.has(s.status) && s.status !== 'incomplete') return s;
  }
  return null;
}

async function hasLiveSubscription(stripe: Stripe, customerId: string): Promise<boolean> {
  return (await liveSubscription(stripe, customerId)) !== null;
}

/**
 * BILL-13: "Switch to Growth" opens the portal on that switch, for Stripe to price and confirm
 * (B5: an upgrade is charged at once). Only an upgrade (a dearer price) of a paid, single-item
 * subscription: the confirm flow is not documented to follow the configuration's
 * schedule_at_period_end, so a downgrade goes to the portal's home page, which does (B5: a
 * cheaper plan waits for the period end).
 */
function switchFlow(sub: Stripe.Subscription, price: Stripe.Price, orgId: string): Stripe.BillingPortal.SessionCreateParams.FlowData | undefined {
  const [item, ...more] = sub.items?.data ?? [];
  if (!item || more.length > 0 || (sub.status !== 'active' && sub.status !== 'trialing')) return undefined;
  // Only between our plans' monthly prices: a negotiated price (Enterprise) or another interval is
  // not compared by amount, and goes to the portal's home page.
  const ours = (p: Stripe.Price) => !!p.lookup_key && p.lookup_key.startsWith(`${STRIPE_APP_TAG}_plan_`) && p.recurring?.interval === 'month' && (p.recurring.interval_count ?? 1) === 1;
  if (!ours(item.price) || !ours(price)) return undefined;
  if (item.price.unit_amount === null || price.unit_amount === null || price.unit_amount <= item.price.unit_amount) return undefined;
  const priceId = price.id;
  return {
    type: 'subscription_update_confirm',
    subscription_update_confirm: { subscription: sub.id, items: [{ id: item.id, price: priceId, quantity: 1 }] },
    after_completion: { type: 'redirect', redirect: { return_url: `${returnUrl(billingPagePath(orgId))}?checkout=switched` } },
  };
}

/** How long a checkout session stays open (Stripe's minimum is 30 minutes). */
const SESSION_MINUTES = 60;

const arrangedByUs = (a: { status: string; compReason: string | null; compedUntil: Date | null }) =>
  a.status === 'COMPED' && a.compReason !== 'LEGACY' && (!a.compedUntil || a.compedUntil > new Date());

/**
 * The org's Stripe customer, made and saved before any transaction (a transaction must not
 * wait on Stripe for it, nor on a second connection). Requests racing here read the same
 * account version, so they send the same idempotency key and get the same customer; once
 * customer.deleted clears it, the version has moved and a new one is made.
 */
async function customerFor(stripe: Stripe, orgId: string, name: string, email: string | null): Promise<string> {
  const account = await prisma.billingAccount.findUniqueOrThrow({ where: { organizationId: orgId }, select: { stripeCustomerId: true, updatedAt: true } });
  if (account.stripeCustomerId) return account.stripeCustomerId;
  // The keyed request is the same for every owner (an email would differ, and Stripe refuses a
  // key reused with other parameters); the email is added after, by whoever made it.
  const customer = await stripe.customers.create(
    { name, metadata: { organizationId: orgId, app: STRIPE_APP_TAG } },
    { idempotencyKey: `${STRIPE_APP_TAG}-customer-${orgId}-${account.updatedAt.getTime()}` },
  );
  const { count } = await prisma.billingAccount.updateMany({ where: { organizationId: orgId, stripeCustomerId: null }, data: { stripeCustomerId: customer.id } });
  if (count === 1 && email) await stripe.customers.update(customer.id, { email }).catch((e) => logger.warn('Could not set the Stripe customer’s email', 'billing', { error: e instanceof Error ? e.message : String(e) }));
  const saved = await prisma.billingAccount.findUniqueOrThrow({ where: { organizationId: orgId }, select: { stripeCustomerId: true } });
  if (!saved.stripeCustomerId) throw new Error('The Stripe customer was not saved');
  return saved.stripeCustomerId;
}

/** An org whose plan someone else decides: refuse checkout and the portal. */
async function arrangedElsewhere(orgId: string): Promise<BillingRedirect | null> {
  const account = await ensureAccount(orgId);
  if (account.billedByOrgId && (await validPayer(orgId, account.billedByOrgId))) {
    return fail(409, 'The organization that pays for yours manages the plan, so there is nothing to change here.');
  }
  return null;
}

export async function startCheckout(stripe: Stripe, orgId: string, planKey: unknown, actor: { userId: string; email: string | null }): Promise<BillingRedirect> {
  if (typeof planKey !== 'string' || !planKey) return fail(400, 'Choose a plan.');
  const plan = await prisma.billingPlan.findUnique({ where: { key: planKey } });
  const enterprise = plan?.key === ENTERPRISE_PLAN;
  if (!plan || !plan.active || (!enterprise && (!plan.selfServe || plan.priceUsdMonthly === null))) return fail(400, 'That plan can’t be bought online. Contact our team about it.');

  const elsewhere = await arrangedElsewhere(orgId);
  if (elsewhere) return elsewhere;

  let price: Stripe.Price | null;
  if (enterprise) {
    const offer = await prisma.billingAccount.findUniqueOrThrow({ where: { organizationId: orgId } });
    if (!offer.enterprisePriceId) return fail(400, 'Enterprise is set up with our team. Contact us about it.');
    price = await offeredPrice(stripe, offer);
    if (!price) return fail(409, 'Your Enterprise price isn’t available right now. Contact our team.');
  } else {
    price = await priceForPlan(stripe, plan.key, plan.priceUsdMonthly as number);
  }
  if (!price) return fail(503, 'Plans can’t be bought online right now. Try again later, or contact our team.');
  const chosen: Stripe.Price = price;
  const tax = await automaticTax(stripe);
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, deletedAt: true } });
  if (!org || org.deletedAt) return fail(404, 'Not found');
  const before = await prisma.billingAccount.findUniqueOrThrow({ where: { organizationId: orgId } });
  if (!enterprise && arrangedByUs(before)) return fail(409, 'Our team arranged your plan; contact us to change it.');
  await customerFor(stripe, orgId, org.name, actor.email);

  return prisma.$transaction(
    async (tx): Promise<BillingRedirect> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BILLING_ACCOUNT_LOCK}::int, hashtext(${orgId}))`;
      const account = await tx.billingAccount.findUniqueOrThrow({ where: { organizationId: orgId } });
      if (!enterprise && arrangedByUs(account)) {
        return fail(409, 'Our team arranged your plan; contact us to change it.');
      }
      // The price our team set was changed or withdrawn since it was read.
      if (enterprise && account.enterprisePriceId !== chosen.id) {
        return fail(409, 'Your Enterprise price just changed. Reload the page and try again.');
      }
      // Linked to a payer since the check above (validPayer cannot run on this connection).
      if (account.billedByOrgId !== before.billedByOrgId) {
        return fail(409, 'Your organization’s billing just changed. Reload the page and try again.');
      }

      // Everything in here goes through tx: the transaction holds this request's connection.
      const customerId = account.stripeCustomerId;
      if (!customerId) throw new Error('The Stripe customer was removed during checkout');
      const live = await liveSubscription(stripe, customerId);
      // A subscription moves to an Enterprise price with our team: the portal cannot offer this org's own price.
      if (live && enterprise) return fail(409, 'Your subscription moves to Enterprise with our team. Contact us about it.');
      if (live) return toPortal(stripe, customerId, orgId, switchFlow(live, chosen, orgId));

      if (account.checkoutSessionId) {
        const previous = await stripe.checkout.sessions.retrieve(account.checkoutSessionId).catch(() => null);
        if (previous?.status === 'complete') return toPortal(stripe, customerId, orgId);
        if (previous?.status === 'open') {
          try {
            await stripe.checkout.sessions.expire(previous.id);
          } catch {
            const again = await stripe.checkout.sessions.retrieve(previous.id);
            if (again.status === 'complete') return toPortal(stripe, customerId, orgId);
            throw new Error('Could not expire the previous checkout session');
          }
        }
      }

      const page = billingPagePath(orgId);
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: customerId,
        line_items: [{ price: chosen.id, quantity: 1 }],
        client_reference_id: orgId,
        metadata: { organizationId: orgId, planKey: plan.key },
        subscription_data: { metadata: { organizationId: orgId } },
        billing_address_collection: 'required',
        customer_update: { address: 'auto', name: 'auto' },
        ...(tax ? { automatic_tax: { enabled: true } } : {}),
        success_url: `${returnUrl(page)}?checkout=done&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${returnUrl(page)}?checkout=cancelled`,
        expires_at: Math.floor(Date.now() / 1000) + SESSION_MINUTES * 60,
      });
      if (!session.url) throw new Error('Stripe returned a checkout session without a URL');
      await tx.billingAccount.update({ where: { organizationId: orgId }, data: { checkoutSessionId: session.id } });
      return { ok: true, kind: 'checkout', url: session.url };
    },
    { maxWait: 10_000, timeout: 45_000 },
  );
}

/**
 * The portal for the org's own customer. An org billed through a payer gets it only while it
 * still has a subscription of its own in Stripe (one paid before the link, or refused by the
 * sync), so that it can cancel it.
 */
export async function openPortal(stripe: Stripe, orgId: string): Promise<BillingRedirect> {
  const elsewhere = await arrangedElsewhere(orgId);
  const account = await prisma.billingAccount.findUnique({ where: { organizationId: orgId }, select: { stripeCustomerId: true } });
  if (elsewhere && !(account?.stripeCustomerId && (await hasLiveSubscription(stripe, account.stripeCustomerId)))) return elsewhere;
  if (!account?.stripeCustomerId) return fail(409, 'There is no subscription to manage yet. Choose a plan first.');
  return toPortal(stripe, account.stripeCustomerId, orgId);
}

/**
 * Closes the org's open checkout session, so it cannot be paid after an admin comps the org
 * or bills it through a payer. Best effort: a session paid in the meantime is caught by the
 * sync (it alerts the admins), and an unexpired one closes on its own within the hour.
 */
export async function expireOpenCheckout(stripe: Stripe, orgId: string): Promise<void> {
  try {
    const account = await prisma.billingAccount.findUnique({ where: { organizationId: orgId }, select: { checkoutSessionId: true } });
    const id = account?.checkoutSessionId;
    if (!id) return;
    const session = await stripe.checkout.sessions.retrieve(id);
    if (session.status === 'open') await stripe.checkout.sessions.expire(id);
    await prisma.billingAccount.updateMany({ where: { organizationId: orgId, checkoutSessionId: id }, data: { checkoutSessionId: null } });
  } catch (e) {
    logger.warn('Could not close an open checkout session', 'billing', { organizationId: orgId, error: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * The success page's sync: the session must be this org's (our customer, its metadata), and
 * then its subscription is applied at once, before the webhook lands.
 */
export async function sessionSubscription(stripe: Stripe, orgId: string, sessionId: unknown): Promise<{ ok: true; subscriptionId: string | null } | { ok: false; status: number; error: string }> {
  if (typeof sessionId !== 'string' || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return { ok: false, status: 400, error: 'That payment link isn’t valid. Your current plan is shown below.' };
  const account = await prisma.billingAccount.findUnique({ where: { organizationId: orgId }, select: { stripeCustomerId: true } });
  const session = await stripe.checkout.sessions.retrieve(sessionId).catch(() => null);
  if (!session || !account?.stripeCustomerId || idOf(session.customer as string | { id: string } | null) !== account.stripeCustomerId || session.metadata?.organizationId !== orgId) {
    return { ok: false, status: 404, error: 'That payment wasn’t for this organization. Its current plan is shown below.' };
  }
  return { ok: true, subscriptionId: session.status === 'complete' ? idOf(session.subscription as string | { id: string } | null) : null };
}

/** For tests. */
export function resetCheckoutCaches(): void {
  taxCache = null;
}
