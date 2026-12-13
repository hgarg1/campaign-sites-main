/**
 * BILL-22 (docs/BILLING_PLAN.md): the launch switch. `billing.enforce`, set from the admin billing
 * page (billing:plans, audited), never by editing rows.
 *
 * - Turning payment enforcement on needs the checklist to pass: this deployment owns the database it would change (production, or one
 *   that says it has its own: preview and local share production's), Stripe is connected in
 *   live mode in production, the webhook signing secret is set, and Stripe sells what the plans
 *   say (the catalogue is synced). The steps done in Stripe's dashboard (Managed Payments, a
 *   dispute ending the subscription) cannot be read, so the admin confirms them.
 * - Turning enforcement off is always allowed: it is the way back.
 * - B14: new organizations always start on Free (drafts only); there is no default to choose.
 *   Enforcement decides whether plans that have ended still build. (Legacy, the plan before
 *   billing, was removed in Phase 7.)
 */
import type Stripe from 'stripe';
import { prisma } from '@/lib/database';
import { billingPlans, ENFORCE_KEY } from '@/lib/billing/entitlements';
import { sellablePlans } from '@/lib/billing/stripe-catalog';
import { keyMode, portalConfigurationId, priceLookupKey, stripeClient, stripeKeyStatus, stripeWebhookSecret } from '@/lib/billing/stripe';

const LAUNCH_LOCK = 7_310_004;

export interface ChecklistItem {
  key: 'database' | 'stripe_live' | 'webhook' | 'catalog';
  ok: boolean;
  label: string;
  detail: string;
}

/** Steps done in Stripe's dashboard, which the app cannot read; the admin confirms them. */
export const MANUAL_STEPS = [
  'Stripe Managed Payments is on in the live account.',
  'Stripe Billing cancels a subscription at the period end when its payment is disputed.',
] as const;

type Env = Record<string, string | undefined>;

/** Whether the plans Stripe sells match ours; the plans out of step, by name. */
async function catalogGaps(stripe: Stripe): Promise<string[]> {
  const plans = sellablePlans((await billingPlans()).values());
  const gaps: string[] = [];
  if (!(await portalConfigurationId(stripe))) gaps.push('the customer portal');
  if (!plans.length) return gaps;
  const { data } = await stripe.prices.list({ lookup_keys: plans.map((p) => priceLookupKey(p.key)), active: true, limit: 100 });
  for (const p of plans) {
    const price = data.find((x) => x.lookup_key === priceLookupKey(p.key));
    const fits = price && price.metadata?.planKey === p.key && price.unit_amount === (p.priceUsdMonthly as number) * 100 && price.currency === 'usd' && price.recurring?.interval === 'month';
    if (!fits) gaps.push(p.name);
  }
  return gaps;
}

export async function launchChecklist(env: Env = process.env): Promise<ChecklistItem[]> {
  const production = env.VERCEL_ENV === 'production';
  const ownDatabase = production || env.BILLING_TEST_DATABASE === 'true';
  const { key, problem } = stripeKeyStatus(env);
  const mode = key ? keyMode(key) : null;
  const stripeOk = !!key && (!production || mode === 'live');
  const items: ChecklistItem[] = [
    {
      key: 'database',
      ok: ownDatabase,
      label: 'Set from production',
      detail: ownDatabase ? 'This deployment changes its own database.' : 'Preview and local deployments share production’s database: set the switches on campaign-sites.com.',
    },
    {
      key: 'stripe_live',
      ok: stripeOk,
      label: production ? 'Stripe connected in live mode' : 'Stripe connected',
      detail: stripeOk ? `Connected (${mode === 'live' ? 'live' : 'test'} mode).` : problem ? `Not connected: ${problem.replace(/_/g, ' ')}.` : 'A test key is never used to charge in production.',
    },
    {
      key: 'webhook',
      ok: !!stripeWebhookSecret(env),
      label: 'Webhook signing secret set',
      detail: stripeWebhookSecret(env) ? 'Payments reach the app.' : 'Without it, payments never reach an organization’s plan.',
    },
  ];
  let catalog: ChecklistItem = { key: 'catalog', ok: false, label: 'Plans synced to Stripe', detail: 'Stripe isn’t connected.' };
  const stripe = key ? stripeClient() : null;
  if (stripe) {
    try {
      const gaps = await catalogGaps(stripe);
      catalog = { ...catalog, ok: gaps.length === 0, detail: gaps.length ? `Out of step: ${gaps.join(', ')}. Press Sync plans to Stripe, in the Stripe card below.` : 'Stripe sells what the plans say.' };
    } catch {
      catalog = { ...catalog, detail: 'Stripe couldn’t be asked just now. Try again.' };
    }
  }
  items.push(catalog);
  return items;
}

export type LaunchResult = { ok: true; changes: Record<string, unknown> } | { ok: false; status: number; error: string; checklist?: ChecklistItem[] };
const fail = (status: number, error: string, checklist?: ChecklistItem[]): LaunchResult => ({ ok: false, status, error, ...(checklist ? { checklist } : {}) });

export async function setLaunch(body: Record<string, unknown>, env: Env = process.env): Promise<LaunchResult> {
  const enforce = body.enforce;
  if (body.defaultPlan !== undefined) return fail(400, 'New organizations always start on Free: there is no default plan to choose');
  if (typeof enforce !== 'boolean') return fail(400, 'enforce must be true or false');
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 500) : null;
  if (!reason) return fail(400, 'A reason is required');

  // The way back (enforcement off) is never held up by the checklist, except that it must change
  // this deployment's own database.
  const checklist = await launchChecklist(env);
  const database = checklist.find((c) => c.key === 'database')!;
  if (!database.ok) return fail(409, database.detail, checklist);
  if (enforce === true) {
    const failing = checklist.filter((c) => !c.ok);
    if (failing.length) return fail(409, `Not ready: ${failing.map((c) => c.label.toLowerCase()).join('; ')}.`, checklist);
    if (body.confirmManual !== true) return fail(409, 'Confirm the steps done in Stripe’s dashboard first.');
  }

  return prisma.$transaction(
    async (tx): Promise<LaunchResult> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LAUNCH_LOCK}::int)`;
      const row = await tx.systemConfig.findUnique({ where: { key: ENFORCE_KEY } });
      await tx.systemConfig.upsert({ where: { key: ENFORCE_KEY }, create: { key: ENFORCE_KEY, value: enforce }, update: { value: enforce } });
      return { ok: true, changes: { before: { enforce: row?.value === true }, after: { enforce }, reason } };
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}
