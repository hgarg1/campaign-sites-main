/**
 * BILL-13: what the tenant billing page shows, in one read.
 *
 * - Everyone who can open the org: the plan, its standing and usage (planUsage's `view` rules,
 *   B7), and the plans on offer.
 * - An OWNER or ADMIN of an org that pays for itself: the account and its recent invoices.
 * - `canChange`: only an OWNER by direct membership starts or changes a subscription (B7).
 * - `online`: 'on' when Stripe is connected, the webhook signing secret is set and the catalogue
 *   has been synced (our portal configuration exists); 'off' when one of them is missing (plans
 *   are arranged with our team); 'unknown' when Stripe could not be asked just now.
 * - `paying`: the org has a subscription that has not ended. For every role: the page must not
 *   tell a paying org that nothing is charged.
 */
import type Stripe from 'stripe';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { billingPlans, entitlements, LEGACY_PLAN, type Features, type Limits } from '@/lib/billing/entitlements';
import { planUsage, type PlanUsage } from '@/lib/billing/plan-usage';
import { portalConfigurationId, stripeClient, stripeWebhookSecret } from '@/lib/billing/stripe';

/** The Enterprise plan's key (lib/billing/enterprise imports Stripe-calling code; this file need not). */
const ENTERPRISE_PLAN = 'enterprise';

export interface BillingPlanCard {
  key: string;
  name: string;
  priceUsdMonthly: number | null;
  /** Bought online; otherwise arranged with our team (Enterprise). */
  selfServe: boolean;
  limits: Limits;
  features: Features;
}

export interface BillingInvoice {
  id: string;
  number: string | null;
  created: string;
  totalUsd: number;
  status: string | null;
  url: string | null;
}

export type BillingOnline = 'on' | 'off' | 'unknown';

export interface BillingSummary {
  role: string;
  canChange: boolean;
  online: BillingOnline;
  paying: boolean;
  usage: PlanUsage;
  plans: BillingPlanCard[];
  /** Null unless the viewer manages an org that pays for itself. */
  account: {
    /** On Legacy: buying any plan ends it (B1). */
    legacy: boolean;
    /** A plan our team arranged (a comp other than Legacy): changed through our team. */
    arranged: boolean;
    /** A Stripe subscription that has not ended: changed in the portal. */
    subscribed: boolean;
    /** The subscription was cancelled (it may still be in grace): a plan is chosen afresh. */
    cancelled: boolean;
    /** The org has a Stripe customer: the portal can show its card and invoices. */
    hasCustomer: boolean;
    /** BILL-18: the Enterprise price our team set for this org, not yet being paid. */
    enterpriseOffer: { amountUsd: number; interval: 'month' | 'year' } | null;
  } | null;
  /** Recent invoices; null when there is nothing to show or Stripe could not be read. */
  invoices: BillingInvoice[] | null;
  invoicesFailed: boolean;
}

const INVOICES_SHOWN = 6;

/** Whether online purchase is set up end to end. Never throws. */
export async function billingOnline(stripe: Stripe | null = stripeClient()): Promise<BillingOnline> {
  if (!stripe || !stripeWebhookSecret()) return 'off';
  try {
    return (await portalConfigurationId(stripe)) !== null ? 'on' : 'off';
  } catch (e) {
    logger.warn('Could not read the Stripe portal configuration', 'billing', { error: e instanceof Error ? e.message : String(e) });
    return 'unknown';
  }
}

/**
 * LIVE-12: an open billing page refreshes itself, and every refresh would list
 * invoices from Stripe, whose rate limit checkout and webhooks share. A
 * customer's list is kept for INVOICES_FRESH_MS per instance; a change to the
 * account (the webhook updates its row) asks again at once.
 */
export const INVOICES_FRESH_MS = 60_000;
const invoiceCache = new Map<string, { at: number; invoices: BillingInvoice[] }>();

async function cachedInvoices(stripe: Stripe, customerId: string, version: string): Promise<BillingInvoice[]> {
  const key = `${customerId}:${version}`;
  const hit = invoiceCache.get(key);
  if (hit && Date.now() - hit.at < INVOICES_FRESH_MS) return hit.invoices;
  const invoices = await recentInvoices(stripe, customerId);
  for (const k of invoiceCache.keys()) if (k.startsWith(`${customerId}:`)) invoiceCache.delete(k);
  if (invoiceCache.size > 500) invoiceCache.clear();
  invoiceCache.set(key, { at: Date.now(), invoices });
  return invoices;
}

/** For tests. */
export function clearInvoiceCacheForTests(): void {
  invoiceCache.clear();
}

async function recentInvoices(stripe: Stripe, customerId: string): Promise<BillingInvoice[]> {
  const { data } = await stripe.invoices.list({ customer: customerId, limit: INVOICES_SHOWN });
  return data
    .filter((i) => i.status !== 'draft')
    .map((i) => ({
      id: i.id ?? '',
      number: i.number,
      created: new Date(i.created * 1000).toISOString(),
      totalUsd: i.total / 100,
      status: i.status ?? null,
      url: i.hosted_invoice_url ?? null,
    }));
}

export async function billingSummary(orgId: string, role: string): Promise<BillingSummary> {
  const manager = role === 'OWNER' || role === 'ADMIN';
  const stripe = stripeClient();
  const [usage, plans, online, row] = await Promise.all([
    planUsage(orgId, manager ? 'manager' : 'member'),
    billingPlans(),
    billingOnline(stripe),
    prisma.billingAccount.findUnique({
      where: { organizationId: orgId },
      select: {
        planKey: true,
        status: true,
        compReason: true,
        compedUntil: true,
        stripeCustomerId: true,
        stripeSubscriptionId: true,
        updatedAt: true,
        enterprisePriceId: true,
        enterpriseAmountCents: true,
        enterpriseInterval: true,
      },
    }),
  ]);
  const paying = !!row?.stripeSubscriptionId && row.status !== 'CANCELED';

  const cards: BillingPlanCard[] = [...plans.values()]
    .filter((p) => p.active && p.key !== LEGACY_PLAN)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((p) => ({ key: p.key, name: p.name, priceUsdMonthly: p.priceUsdMonthly, selfServe: p.selfServe, limits: p.limits, features: p.features }));

  // planUsage hides the account from a manager whose org is billed through a payer.
  const own = manager && usage.account !== null;
  let account: BillingSummary['account'] = null;
  if (own) {
    // No row yet: the org reads the default plan (Legacy today), with no customer.
    const legacy = row ? row.planKey === LEGACY_PLAN && row.status === 'COMPED' : usage.plan.key === LEGACY_PLAN;
    const arranged = !!row && row.status === 'COMPED' && row.compReason !== 'LEGACY' && (!row.compedUntil || row.compedUntil > new Date());
    account = {
      legacy,
      arranged,
      subscribed: paying,
      cancelled: row?.status === 'CANCELED',
      hasCustomer: !!row?.stripeCustomerId,
      enterpriseOffer:
        // Started through Checkout only: an org already paying through Stripe moves with our team.
        row?.enterprisePriceId && row.enterpriseAmountCents && !paying
          ? { amountUsd: row.enterpriseAmountCents / 100, interval: row.enterpriseInterval === 'year' ? 'year' : 'month' }
          : null,
    };
  }

  let invoices: BillingInvoice[] | null = null;
  let invoicesFailed = false;
  if (own && stripe && row?.stripeCustomerId) {
    try {
      invoices = await cachedInvoices(stripe, row.stripeCustomerId, row.updatedAt instanceof Date ? String(row.updatedAt.getTime()) : '');
    } catch (e) {
      invoicesFailed = true;
      logger.warn('Could not list Stripe invoices', 'billing', { orgId, error: e instanceof Error ? e.message : String(e) });
    }
  }

  return { role, canChange: role === 'OWNER', online, paying, usage, plans: cards, account, invoices, invoicesFailed };
}

/**
 * BILL-14: the tenant-wide banner's data. Cheap (no Stripe call), so every tenant page can ask.
 * Dates are the account's: only for an OWNER or ADMIN of an org that pays for itself (B7).
 */
export interface BillingStanding {
  /**
   * past_due: a payment is due, inside the grace period. unpaid: still due after it (B13: paid
   * features off). ending: grace for another reason (a cancelled plan, an arranged plan that
   * ended, an org freed from its payer): the plan ends on `until`. lapsed: no plan.
   * comp_ending: a plan our team arranged ends within COMP_NOTICE_DAYS.
   */
  kind: 'past_due' | 'unpaid' | 'ending' | 'lapsed' | 'comp_ending' | null;
  /** For comp_ending: arranged by our team (not Legacy), so it is extended through us, not bought. */
  arranged: boolean;
  planName: string;
  ended: boolean;
  enforce: boolean;
  billedThrough: boolean;
  canChange: boolean;
  until: string | null;
}

/** How long before a plan arranged with our team ends that the banner starts saying so. */
export const COMP_NOTICE_DAYS = 14;

export async function billingStanding(orgId: string, role: string, now = new Date()): Promise<BillingStanding> {
  const e = await entitlements(orgId, now);
  const billedThrough = e.payerOrgId !== orgId;
  const manager = (role === 'OWNER' || role === 'ADMIN') && !billedThrough;
  const overdue = e.status === 'PAST_DUE' || e.status === 'UNPAID';
  let kind: BillingStanding['kind'] = null;
  let until: Date | null = null;
  let arranged = false;
  if (e.standing === 'grace') {
    kind = overdue ? 'past_due' : 'ending';
    until = e.graceEndsAt;
  } else if (e.standing === 'lapsed') {
    kind = overdue ? 'unpaid' : 'lapsed';
  } else if (manager && e.status === 'COMPED' && e.compedUntil && e.compedUntil.getTime() - now.getTime() < COMP_NOTICE_DAYS * 86_400_000) {
    kind = 'comp_ending';
    until = e.compedUntil;
    const row = await prisma.billingAccount.findUnique({ where: { organizationId: orgId }, select: { compReason: true } });
    arranged = row?.compReason !== 'LEGACY';
  }
  return {
    kind,
    arranged,
    planName: e.plan.name,
    ended: e.ended,
    enforce: e.enforce,
    billedThrough,
    canChange: role === 'OWNER' && !billedThrough,
    until: manager && until ? until.toISOString() : null,
  };
}
