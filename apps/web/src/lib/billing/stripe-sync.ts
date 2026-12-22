/**
 * BILL-12: Stripe's subscriptions, applied to our billing accounts.
 *
 * Rules (BILLING_PLAN.md "Stripe" and its security rules):
 * - The org is our mapping (`stripeCustomerId`), not anyone's metadata. A customer we
 *   created and never saved (a crash in between) is adopted from its `metadata.organizationId`
 *   (with our `metadata.app`, naming an org not deleted) only while that org has no customer.
 *   Metadata naming another org is refused.
 * - The subscription is always re-read from Stripe; the plan comes from its one item's price
 *   `metadata.planKey`. An unknown price, or not exactly one item, grants nothing.
 * - "Newer" is `event.created`: `stripeSyncedAt` holds the newest event applied, and an older
 *   one changes nothing. A sync from the success page re-reads without moving it.
 * - One current subscription per org. Another one becomes current only when the current one
 *   has ended; a second *live* one is never applied and the platform admins are told to
 *   refund it. A late event for an old subscription cannot touch the new one.
 * - Each event is recorded in `billing_events` in the same transaction as its change, so a
 *   retry never applies it twice and a failure never drops it (the route answers 5xx).
 */
import type Stripe from 'stripe';
import { Prisma, type BillingAccount, type BillingStatus } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { notifyAdmins } from '@/lib/notifications';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { ensureAccount } from '@/lib/billing/admin';
import { validPayer } from '@/lib/billing/entitlements';
import { ENDED_SUBSCRIPTION, idOf, STRIPE_APP_TAG } from '@/lib/billing/stripe';
import { sendPlanNotices } from '@/lib/billing/notices';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const BILLING_ACCOUNT_LOCK = 7_310_003;

/** B4: full service this long after the first failed payment, while Stripe retries. */
export const GRACE_DAYS = 14;

const STATUS: Record<string, BillingStatus> = {
  active: 'ACTIVE',
  trialing: 'TRIALING',
  past_due: 'PAST_DUE',
  unpaid: 'UNPAID',
  incomplete: 'INCOMPLETE',
  incomplete_expired: 'CANCELED',
  canceled: 'CANCELED',
  paused: 'UNPAID',
};
const PAYING: BillingStatus[] = ['ACTIVE', 'TRIALING'];
/** Only a subscription Stripe has been paid for (or is trialling) takes over an account. */
const PAID_STRIPE = new Set(['active', 'trialing']);
const OVERDUE: BillingStatus[] = ['PAST_DUE', 'UNPAID'];

export type SyncOutcome =
  | 'applied'
  | 'duplicate'
  | 'stale'
  | 'old_subscription'
  | 'second_live'
  | 'unknown_price'
  | 'mismatch'
  | 'unmatched'
  | 'recorded'
  | 'not_paid_yet'
  | 'billed_through';

export interface EventContext {
  /** The Stripe event, when there is one: recorded, and its `created` orders changes. */
  eventId?: string;
  eventType?: string;
  eventCreated?: Date;
  now?: Date;
  /** BILL-17: a refund's or a dispute's amount, kept with the event for the admin overview. */
  amountCents?: number;
}

type Tx = Prisma.TransactionClient;

/**
 * PUSH-7: an organization's account changed (after the commit). Its billing and usage screens
 * look again, and so do those of the organizations it pays for, whose plan is its plan. Not
 * awaited: the route or the sweep's own request keeps it alive; it never throws.
 * `admin:billing` is the Stripe webhook route's, once per event.
 */
async function publishAccountChanged(organizationId: string): Promise<void> {
  let payees: { organizationId: string }[] = [];
  try {
    payees = (await prisma.billingAccount.findMany({ where: { billedByOrgId: organizationId }, select: { organizationId: true } })) ?? [];
  } catch {
    // The organization's own topics still go.
  }
  publishSoon(
    ...[organizationId, ...payees.map((p) => p.organizationId)].flatMap((id) => [topics.org(id).billing, topics.org(id).usage]),
    // The admin's billing overview counts plans and statuses (PUSH-12).
    topics.admin.billing,
  );
}

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/** Records the event in the transaction; false when it was recorded before. */
async function recordEvent(tx: Tx, ctx: EventContext, organizationId: string | null): Promise<void> {
  if (!ctx.eventId) return;
  await tx.billingEvent.create({ data: { eventId: ctx.eventId, type: ctx.eventType ?? 'unknown', organizationId, amountCents: ctx.amountCents ?? null } });
}

/** Runs `fn` under the org's account lock, recording the event with it. 'duplicate' when already processed. */
async function underLock<T>(organizationId: string | null, ctx: EventContext, fn: (tx: Tx) => Promise<T>): Promise<T | 'duplicate'> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        if (organizationId) await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BILLING_ACCOUNT_LOCK}::int, hashtext(${organizationId}))`;
        await recordEvent(tx, ctx, organizationId);
        return fn(tx);
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
  } catch (e) {
    if (isUniqueViolation(e) && ctx.eventId && (await prisma.billingEvent.findUnique({ where: { eventId: ctx.eventId } }))) return 'duplicate';
    throw e;
  }
}

/** Whether this event was processed already (a cheap check before calling Stripe). */
export async function alreadyProcessed(eventId: string): Promise<boolean> {
  return !!(await prisma.billingEvent.findUnique({ where: { eventId }, select: { eventId: true } }));
}

/**
 * The account a Stripe customer belongs to. Our mapping first; else a customer we created
 * (its metadata names the org) whose org has no customer yet is adopted.
 */
export async function accountForCustomer(stripe: Stripe, customerId: string): Promise<BillingAccount | 'unmatched' | 'mismatch'> {
  const mapped = await prisma.billingAccount.findUnique({ where: { stripeCustomerId: customerId } });
  if (mapped) return mapped;
  const customer = await stripe.customers.retrieve(customerId);
  if (customer.deleted) return 'unmatched';
  const orgId = customer.metadata?.organizationId;
  if (!orgId || customer.metadata?.app !== STRIPE_APP_TAG) return 'unmatched';
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { id: true, deletedAt: true } });
  if (!org || org.deletedAt) return 'unmatched';
  const account = await ensureAccount(orgId);
  if (account.stripeCustomerId && account.stripeCustomerId !== customerId) return 'mismatch';
  const { count } = await prisma.billingAccount.updateMany({ where: { organizationId: orgId, stripeCustomerId: null }, data: { stripeCustomerId: customerId } });
  if (count === 1) logger.warn('Adopted a Stripe customer we created but never saved', 'billing', { organizationId: orgId, customerId });
  return (await prisma.billingAccount.findUnique({ where: { stripeCustomerId: customerId } })) ?? 'mismatch';
}

/**
 * The plan a subscription pays for, from its one item's price metadata. An Enterprise price made
 * for one organization (BILL-18) names it: on any other organization it grants nothing.
 */
function planOf(sub: Stripe.Subscription): { planKey: string; item: Stripe.SubscriptionItem; priceOrgId: string | null } | null {
  if (sub.items.data.length !== 1) return null;
  const item = sub.items.data[0];
  const planKey = typeof item.price === 'object' ? item.price.metadata?.planKey : undefined;
  return planKey ? { planKey, item, priceOrgId: item.price.metadata?.organizationId || null } : null;
}

const MONTHS: Record<string, number> = { day: 12 / 365, week: 12 / 52, month: 1, year: 12 };

/** BILL-17: what an item costs a month (a yearly price / 12), in cents; null when Stripe does not say. */
export function monthlyCents(item: Stripe.SubscriptionItem): number | null {
  const price = item.price;
  const months = price.recurring ? MONTHS[price.recurring.interval] * (price.recurring.interval_count || 1) : undefined;
  if (price.unit_amount === null || price.unit_amount === undefined || !months) return null;
  return Math.round((price.unit_amount * (item.quantity ?? 1)) / months);
}

/** The plan a scheduled change (a downgrade at the period end) moves to, if any. */
function pendingPlanOf(sub: Stripe.Subscription, periodEnd: number, planKey: string): string | null {
  const schedule = typeof sub.schedule === 'object' ? sub.schedule : null;
  if (!schedule) return null;
  const next = schedule.phases.find((p) => p.start_date >= periodEnd);
  const price = next?.items[0]?.price;
  const key = price && typeof price === 'object' && !('deleted' in price && price.deleted) ? (price as Stripe.Price).metadata?.planKey : undefined;
  return key && key !== planKey ? key : null;
}

async function alert(title: string, message: string, data: Record<string, unknown>): Promise<void> {
  logger.warn(title, 'billing', data);
  await notifyAdmins({ type: 'BILLING_ALERT', title, body: message, data }).catch((e) => logger.error('Billing alert failed', 'billing', e, data));
}

/**
 * Applies a subscription, re-read from Stripe, to its org's account. Throws on a Stripe or
 * database failure (the webhook answers 5xx and Stripe retries).
 *
 * A subscription that is not yet the account's takes it over only once it is paid (active or
 * trialing): a declined card or an abandoned 3D Secure check leaves it `incomplete`, then
 * `incomplete_expired`, and must not cost an org its plan. It replaces the
 * current one only when that one has ended in Stripe (re-read, so an old subscription's late
 * `deleted` event cannot make a legitimate new one look like a second). It never lands on an
 * org billed through a payer (B6: nobody pays twice); the admins are told to refund it.
 */
export async function syncSubscription(stripe: Stripe, subscriptionId: string, ctx: EventContext = {}): Promise<SyncOutcome> {
  const now = ctx.now ?? new Date();
  const sub = await stripe.subscriptions.retrieve(subscriptionId, { expand: ['items.data.price', 'schedule.phases.items.price'] });
  const customerId = idOf(sub.customer as string | { id: string });
  const account = customerId ? await accountForCustomer(stripe, customerId) : 'unmatched';
  // Not ours (no mapping, and no metadata naming a live org): a retry would not change that.
  if (account === 'unmatched') {
    const r = await underLock(null, ctx, async () => 'unmatched' as const);
    // BILL-18: one made in Stripe's dashboard on a customer of no organization grants nothing: say so
    // once, when it is made, so a sale set up by hand is not left unapplied unnoticed.
    if (r === 'unmatched' && ctx.eventType === 'customer.subscription.created') {
      await alert('A Stripe subscription for a customer that isn’t an organization', `Subscription ${sub.id} (customer ${customerId ?? 'none'}) was not applied: its customer is not one of ours. To bill an organization, set its Enterprise price on its 💳 Billing tab, or start its plan from its billing page.`, {
        subscriptionId: sub.id,
        customerId,
      });
    }
    return r;
  }
  if (account === 'mismatch' || (sub.metadata?.organizationId && sub.metadata.organizationId !== account.organizationId)) {
    await underLock(null, ctx, async () => undefined);
    await alert('Stripe subscription names another organization', `Subscription ${sub.id} was not applied: its customer and its metadata disagree about the organization.`, {
      subscriptionId: sub.id,
      customerId,
    });
    return 'mismatch';
  }
  const orgId = account.organizationId;
  const plan = planOf(sub);
  const live = !ENDED_SUBSCRIPTION.has(sub.status);
  const takeover = account.stripeSubscriptionId !== sub.id && live && PAID_STRIPE.has(sub.status);

  // Read before the lock (no Stripe or second-connection wait while holding it), and checked
  // again under it: whether the current subscription has ended in Stripe, and the payer link.
  const current = takeover && account.stripeSubscriptionId && account.status !== 'CANCELED' ? account.stripeSubscriptionId : null;
  const currentEndedInStripe = current ? await subscriptionEnded(stripe, current) : false;
  const billedThrough = takeover && account.billedByOrgId ? await validPayer(orgId, account.billedByOrgId) : false;

  let endedComp: string | null = null;
  // BILL-18: an Enterprise price of this org's that is no longer the one our team set (changed or
  // withdrawn while the owner was paying): applied, as Stripe charges it, and told to the admins.
  let staleOffer: { set: string | null } | null = null;
  // BILL-15: the grace this event started, told to the owners at once (the sweep tells the rest).
  let graceStarted: BillingAccount | null = null;
  const outcome = await underLock(orgId, ctx, async (tx): Promise<SyncOutcome> => {
    const acct = await tx.billingAccount.findUniqueOrThrow({ where: { organizationId: orgId } });
    if (ctx.eventCreated && acct.stripeSyncedAt && ctx.eventCreated < acct.stripeSyncedAt) return 'stale';

    const isCurrent = acct.stripeSubscriptionId === sub.id;
    if (!isCurrent) {
      if (!live) return 'old_subscription';
      if (!PAID_STRIPE.has(sub.status)) return 'not_paid_yet';
      // What was read before the lock changed: Stripe retries, and the next try reads afresh.
      if (acct.stripeSubscriptionId !== account.stripeSubscriptionId || acct.status !== account.status || acct.billedByOrgId !== account.billedByOrgId) {
        throw new Error('The billing account changed while applying; retry');
      }
      if (billedThrough) return 'billed_through';
      if (current && !currentEndedInStripe) return 'second_live';
    }

    if (!plan || (plan.priceOrgId && plan.priceOrgId !== orgId)) return 'unknown_price';
    const known = await tx.billingPlan.findUnique({ where: { key: plan.planKey }, select: { key: true } });
    if (!known) return 'unknown_price';

    const status = STATUS[sub.status] ?? 'UNPAID';
    const periodEnd = plan.item.current_period_end;
    const graceEndsAt = OVERDUE.includes(status) ? (acct.graceEndsAt ?? new Date(now.getTime() + GRACE_DAYS * 86_400_000)) : PAYING.includes(status) ? null : acct.graceEndsAt;
    const newer = ctx.eventCreated && (!acct.stripeSyncedAt || ctx.eventCreated > acct.stripeSyncedAt) ? ctx.eventCreated : acct.stripeSyncedAt;
    // The Enterprise price our team set for this org (BILL-18) is the arrangement taking its next step: no alert.
    const offered = !!acct.enterprisePriceId && plan.item.price.id === acct.enterprisePriceId;
    if (!isCurrent && !offered && acct.status === 'COMPED' && acct.compReason && (!acct.compedUntil || acct.compedUntil > now)) {
      endedComp = acct.compReason;
    }
    if (!isCurrent && !offered && plan.planKey === 'enterprise' && plan.priceOrgId === orgId) staleOffer = { set: acct.enterprisePriceId };
    const hadGrace = acct.graceEndsAt !== null;
    const updated = await tx.billingAccount.update({
      where: { organizationId: orgId },
      data: {
        stripeSubscriptionId: sub.id,
        planKey: plan.planKey,
        status,
        currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : null,
        cancelAtPeriodEnd: sub.cancel_at_period_end || sub.cancel_at !== null,
        pendingPlanKey: live ? pendingPlanOf(sub, periodEnd, plan.planKey) : null,
        stripeMonthlyCents: monthlyCents(plan.item),
        graceEndsAt,
        stripeSyncedAt: newer,
        // A paid subscription taking over ends a comp, and Free (B14): the plan is what they bought.
        ...(isCurrent ? {} : { compReason: null, compedUntil: null, checkoutSessionId: null }),
      },
    });
    if (OVERDUE.includes(status) && !hadGrace) graceStarted = updated;
    return 'applied';
  });

  if (outcome === 'applied') {
    await publishAccountChanged(orgId);
    await writeAuditLog({
      orgId,
      actorUserId: 'stripe',
      action: 'billing.subscription',
      extra: { subscriptionId: sub.id, status: sub.status, planKey: plan?.planKey, eventId: ctx.eventId, eventType: ctx.eventType },
    });
    if (graceStarted) await sendPlanNotices(graceStarted, now);
    if (staleOffer) {
      const { set } = staleOffer as { set: string | null };
      await alert(
        'Enterprise started on a price our team no longer offers',
        set
          ? `Subscription ${sub.id} pays ${plan!.item.price.id}, not ${set}, the price set now. The organization pays that amount until the subscription is changed in Stripe.`
          : `Subscription ${sub.id} pays ${plan!.item.price.id}, and no Enterprise price is set for the organization here (withdrawn, or made by hand in Stripe). Check the amount in Stripe.`,
        { organizationId: orgId, subscriptionId: sub.id, priceId: plan!.item.price.id, setPriceId: set },
      );
    }
    if (endedComp) {
      await alert('A paid subscription replaced a plan our team arranged', `Subscription ${sub.id} now decides the organization's plan, ending its ${endedComp} comp. If the comp should stand, refund and cancel the subscription in Stripe, then comp the organization again.`, {
        organizationId: orgId,
        subscriptionId: sub.id,
      });
    }
  } else if (outcome === 'second_live') {
    await alert('A second Stripe subscription for one organization', `Subscription ${sub.id} was not applied: the organization already has a live subscription. Refund and cancel the extra one in Stripe.`, {
      organizationId: orgId,
      subscriptionId: sub.id,
    });
  } else if (outcome === 'billed_through') {
    await alert('A subscription for an organization another one pays for', `Subscription ${sub.id} was not applied: an organization above pays for this one. Refund and cancel it in Stripe.`, {
      organizationId: orgId,
      payerOrgId: account.billedByOrgId,
      subscriptionId: sub.id,
    });
  } else if (outcome === 'unknown_price') {
    await alert('A Stripe subscription with a price we do not sell', `Subscription ${sub.id} was not applied: it needs exactly one item whose price names one of our plans (an Enterprise price, this organization).`, {
      organizationId: orgId,
      subscriptionId: sub.id,
    });
  }
  return outcome;
}

/** Whether a subscription has ended in Stripe (one Stripe no longer has counts as ended). */
async function subscriptionEnded(stripe: Stripe, subscriptionId: string): Promise<boolean> {
  try {
    return ENDED_SUBSCRIPTION.has((await stripe.subscriptions.retrieve(subscriptionId)).status);
  } catch (e) {
    if ((e as { code?: string })?.code === 'resource_missing') return true;
    throw e;
  }
}

/** An event that changes nothing here: recorded so it is not processed twice. */
async function recordOnly(ctx: EventContext, organizationId: string | null): Promise<SyncOutcome> {
  const r = await underLock(organizationId, ctx, async () => 'recorded' as const);
  return r;
}

/** The org name for an alert, when the customer is ours. */
async function orgOfCustomer(customerId: string | null): Promise<{ id: string; name: string } | null> {
  if (!customerId) return null;
  const a = await prisma.billingAccount.findUnique({ where: { stripeCustomerId: customerId }, select: { organization: { select: { id: true, name: true } } } });
  return a?.organization ?? null;
}

function invoiceSubscription(invoice: Stripe.Invoice): string | null {
  return idOf(invoice.parent?.subscription_details?.subscription as string | { id: string } | undefined);
}

/** Handles one verified event. Throws when it should be retried. */
export async function handleStripeEvent(stripe: Stripe, event: Stripe.Event, now = new Date()): Promise<SyncOutcome> {
  const ctx: EventContext = { eventId: event.id, eventType: event.type, eventCreated: new Date(event.created * 1000), now };
  if (await alreadyProcessed(event.id)) return 'duplicate';

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      const subId = session.mode === 'subscription' ? idOf(session.subscription as string | { id: string } | null) : null;
      if (!subId) return recordOnly(ctx, null);
      return syncSubscription(stripe, subId, ctx);
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return syncSubscription(stripe, event.data.object.id, ctx);
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const subId = invoiceSubscription(event.data.object);
      if (!subId) return recordOnly(ctx, (await orgOfCustomer(idOf(event.data.object.customer as string | { id: string } | null)))?.id ?? null);
      return syncSubscription(stripe, subId, ctx);
    }
    case 'charge.refunded':
    case 'charge.dispute.created': {
      const obj = event.data.object as Stripe.Charge | Stripe.Dispute;
      // A dispute names its charge, not the customer: the charge does.
      const charge = obj.object === 'dispute' ? await stripe.charges.retrieve(idOf(obj.charge as string | { id: string })!).catch(() => null) : (obj as Stripe.Charge);
      const org = await orgOfCustomer(idOf((charge?.customer ?? null) as string | { id: string } | null));
      // BILL-17: the amount refunded or disputed, for the admin overview.
      const amount = obj.object === 'dispute' ? (obj as Stripe.Dispute).amount : (obj as Stripe.Charge).amount_refunded;
      const outcome = await recordOnly({ ...ctx, amountCents: typeof amount === 'number' ? amount : undefined }, org?.id ?? null);
      if (outcome !== 'duplicate') {
        const what = event.type === 'charge.refunded' ? 'A charge was refunded' : 'A payment was disputed';
        await alert(`${what} in Stripe`, `${what}${org ? ` for ${org.name}` : ''}. Nothing changes automatically: check the account in Stripe.`, {
          eventId: event.id,
          organizationId: org?.id,
          objectId: obj.id,
        });
      }
      return outcome;
    }
    case 'customer.deleted': {
      const customerId = event.data.object.id;
      const acct = await prisma.billingAccount.findUnique({ where: { stripeCustomerId: customerId }, select: { organizationId: true } });
      if (!acct) return recordOnly(ctx, null);
      return (await underLock(acct.organizationId, ctx, async (tx) => {
        const a = await tx.billingAccount.findUniqueOrThrow({ where: { organizationId: acct.organizationId } });
        await tx.billingAccount.update({
          where: { organizationId: acct.organizationId },
          // The org can subscribe again; a subscription that was live ended with the customer.
          data: {
            stripeCustomerId: null,
            stripeSubscriptionId: null,
            checkoutSessionId: null,
            ...(a.stripeSubscriptionId && a.status !== 'CANCELED' && a.status !== 'COMPED' ? { status: 'CANCELED' as const, pendingPlanKey: null } : {}),
          },
        });
        return 'applied' as const;
      }).then(async (r) => {
        if (r === 'applied') await publishAccountChanged(acct.organizationId);
        return r;
      })) as SyncOutcome;
    }
    default:
      return recordOnly(ctx, null);
  }
}
