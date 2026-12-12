/**
 * BILL-22 (docs/BILLING_PLAN.md): the launch switch. The two switches, `billing.enforce` and
 * `billing.defaultPlan`, set from the admin billing page (billing:plans, audited), never by
 * editing rows.
 *
 * - Turning payment enforcement on, or making new organizations start on a paid plan, needs the
 *   checklist to pass: this deployment owns the database it would change (production, or one
 *   that says it has its own: preview and local share production's), Stripe is connected in
 *   live mode in production, the webhook signing secret is set, and Stripe sells what the plans
 *   say (the catalogue is synced). The steps done in Stripe's dashboard (Managed Payments, a
 *   dispute ending the subscription) cannot be read, so the admin confirms them.
 * - Turning enforcement off is always allowed: it is the way back.
 * - Before the default moves off Legacy, every organization still without an account (created
 *   since Phase 1) gets a Legacy plan ending 60 days later; its owners are told then, and again
 *   14 and 3 days before (lib/billing/notices), so no organization changes silently.
 */
import type Stripe from 'stripe';
import { prisma } from '@/lib/database';
import { billingPlans, DEFAULT_PLAN_KEY, ENFORCE_KEY, LEGACY_PLAN } from '@/lib/billing/entitlements';

/** When the Legacy given at the last move off Legacy ends: found again, by that date, to undo it. */
export const LAUNCH_LEGACY_UNTIL_KEY = 'billing.launchLegacyUntil';
import { sellablePlans } from '@/lib/billing/stripe-catalog';
import { keyMode, portalConfigurationId, priceLookupKey, stripeClient, stripeKeyStatus, stripeWebhookSecret } from '@/lib/billing/stripe';

/** B9: a Legacy plan given at launch runs this long, so its owners have time to choose. */
export const LAUNCH_LEGACY_DAYS = 60;
const LAUNCH_LOCK = 7_310_004;
const DAY = 86_400_000;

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

/** The end (UTC) of the day `days` from now. */
function endOfDayIn(now: Date, days: number): Date {
  const d = new Date(now.getTime() + days * DAY);
  d.setUTCHours(23, 59, 59, 999);
  return d;
}

export async function setLaunch(body: Record<string, unknown>, now = new Date(), env: Env = process.env): Promise<LaunchResult> {
  const enforce = body.enforce;
  const defaultPlan = body.defaultPlan;
  if (enforce !== undefined && typeof enforce !== 'boolean') return fail(400, 'enforce must be true or false');
  if (defaultPlan !== undefined && (typeof defaultPlan !== 'string' || !defaultPlan)) return fail(400, 'defaultPlan must be a plan key');
  if (enforce === undefined && defaultPlan === undefined) return fail(400, 'Nothing to change');
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 500) : null;
  if (!reason) return fail(400, 'A reason is required');

  if (typeof defaultPlan === 'string') {
    const plan = (await billingPlans()).get(defaultPlan);
    const buyable = plan && plan.active && plan.selfServe && plan.priceUsdMonthly !== null;
    if (defaultPlan !== LEGACY_PLAN && !buyable) return fail(400, 'New organizations start on Legacy or on a plan they can buy online');
  }

  const goingLive = enforce === true || (typeof defaultPlan === 'string' && defaultPlan !== LEGACY_PLAN);
  // The way back (enforcement off, Legacy for new organizations) is never held up by the checklist,
  // except that it must change this deployment's own database.
  const checklist = await launchChecklist(env);
  const database = checklist.find((c) => c.key === 'database')!;
  if (!database.ok) return fail(409, database.detail, checklist);
  if (goingLive) {
    const failing = checklist.filter((c) => !c.ok);
    if (failing.length) return fail(409, `Not ready: ${failing.map((c) => c.label.toLowerCase()).join('; ')}.`, checklist);
    if (body.confirmManual !== true) return fail(409, 'Confirm the steps done in Stripe’s dashboard first.');
  }

  const result = await prisma.$transaction(
    async (tx): Promise<LaunchResult> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LAUNCH_LOCK}::int)`;
      const rows = await tx.systemConfig.findMany({ where: { key: { in: [ENFORCE_KEY, DEFAULT_PLAN_KEY, LAUNCH_LEGACY_UNTIL_KEY] } } });
      const was = {
        enforce: rows.find((r) => r.key === ENFORCE_KEY)?.value === true,
        defaultPlan: (() => {
          const v = rows.find((r) => r.key === DEFAULT_PLAN_KEY)?.value;
          return typeof v === 'string' && v ? v : LEGACY_PLAN;
        })(),
      };
      let comped = 0;
      let compedUntil: Date | null = null;
      if (typeof defaultPlan === 'string' && defaultPlan !== LEGACY_PLAN && was.defaultPlan === LEGACY_PLAN) {
        // Organizations with no account read the default plan: each gets its Legacy plan first,
        // with an end date, so the change reaches nobody silently.
        compedUntil = endOfDayIn(now, LAUNCH_LEGACY_DAYS);
        comped = await giveLegacy(tx, compedUntil);
        const value = compedUntil.toISOString();
        await tx.systemConfig.upsert({ where: { key: LAUNCH_LEGACY_UNTIL_KEY }, create: { key: LAUNCH_LEGACY_UNTIL_KEY, value }, update: { value } });
      }
      // Back to Legacy: the organizations given Legacy with an end date when it was left read Legacy
      // like every other again, so their Legacy no longer ends (ended already, it comes back). Those
      // that bought a plan, or whose date our team changed since, are left as they are.
      let restored = 0;
      if (defaultPlan === LEGACY_PLAN && was.defaultPlan !== LEGACY_PLAN) {
        const given = rows.find((r) => r.key === LAUNCH_LEGACY_UNTIL_KEY)?.value;
        if (typeof given === 'string' && !Number.isNaN(Date.parse(given))) {
          const r = await tx.billingAccount.updateMany({
            where: { status: 'COMPED', compReason: 'LEGACY', compedUntil: new Date(given), stripeSubscriptionId: null },
            data: { compedUntil: null },
          });
          restored = r.count;
        }
        await tx.systemConfig.deleteMany({ where: { key: LAUNCH_LEGACY_UNTIL_KEY } });
      }
      if (enforce !== undefined) {
        await tx.systemConfig.upsert({ where: { key: ENFORCE_KEY }, create: { key: ENFORCE_KEY, value: enforce }, update: { value: enforce } });
      }
      if (typeof defaultPlan === 'string') {
        await tx.systemConfig.upsert({ where: { key: DEFAULT_PLAN_KEY }, create: { key: DEFAULT_PLAN_KEY, value: defaultPlan }, update: { value: defaultPlan } });
      }
      return {
        ok: true,
        changes: {
          before: was,
          after: { enforce: enforce ?? was.enforce, defaultPlan: defaultPlan ?? was.defaultPlan },
          legacyGiven: comped,
          legacyUntil: compedUntil?.toISOString() ?? null,
          legacyRestored: restored,
          reason,
        },
      };
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
  // An organization created while the switch was being made (committed after the statement above
  // read, before the switch committed) gets its Legacy plan too: once more, now the switch is seen.
  if (result.ok && result.changes.legacyUntil) {
    const late = await giveLegacy(prisma, new Date(result.changes.legacyUntil as string));
    if (late) result.changes.legacyGiven = (result.changes.legacyGiven as number) + late;
  }
  return result;
}

/** Legacy until `until` for every live organization still without an account. */
function giveLegacy(db: Pick<typeof prisma, '$executeRaw'>, until: Date): Promise<number> {
  return db.$executeRaw`
    INSERT INTO "billing_accounts" ("id", "organizationId", "planKey", "status", "compReason", "compedUntil", "updatedAt")
    SELECT gen_random_uuid()::text, o."id", ${LEGACY_PLAN}, 'COMPED'::"BillingStatus", 'LEGACY'::"CompReason", ${until}, NOW()
    FROM "organizations" o
    WHERE o."deletedAt" IS NULL AND NOT EXISTS (SELECT 1 FROM "billing_accounts" b WHERE b."organizationId" = o."id")
    ON CONFLICT ("organizationId") DO NOTHING`;
}
