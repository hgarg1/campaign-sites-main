/**
 * BILL-4 (docs/BILLING_PLAN.md): what an org may do, from its plan, its overrides,
 * the org that pays for it, and its standing. Every billing check reads this; it
 * never calls Stripe, so a Stripe outage cannot block a page.
 *
 * - The plan is the payer's (the org itself, or an ancestor billing it). An org
 *   without an account reads `billing.defaultPlan` (Free, B14).
 * - B14: Free is drafts only. It is in good standing (nothing is owed), but work that costs
 *   money or puts a site live (builds, AI, cut-outs, publishing) is refused as `free_plan`.
 * - Overrides are the org's own, newest last (newest wins), ignored once expired
 *   or revoked. On an org billed through a payer, an override's build and budget
 *   figures cap the org's share of the payer's pool.
 * - Builds and the model budget are pooled across the payer and every org billed
 *   through it (`pool`), so a party's children share one budget.
 * - Anything unreadable fails closed: a missing limit is 0, a missing feature is off.
 */
import type { BillingAccount, BillingStatus, BillingPlan } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { isAncestor } from '@/lib/ancestry';
import { monthKey, monthStart } from '@/lib/billing/budget';

export const LIMIT_KEYS = ['sites', 'customDomains', 'buildsPerMonth', 'llmBudgetUsdPerMonth', 'storageBytes'] as const;
export const FEATURE_KEYS = ['crmSync', 'photoCutouts', 'whiteLabel', 'childOrgs', 'customComponents'] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
export type FeatureKey = (typeof FEATURE_KEYS)[number];
/** A number, or null for unlimited. */
export type Limits = Record<LimitKey, number | null>;
export type Features = Record<FeatureKey, boolean>;
export type Standing = 'good' | 'grace' | 'lapsed';

export const ENFORCE_KEY = 'billing.enforce';
export const DEFAULT_PLAN_KEY = 'billing.defaultPlan';
/** B14: where new organizations start: one draft site, nothing built or published. */
export const FREE_PLAN = 'free';

export const LIMIT_LABELS: Record<LimitKey, string> = {
  sites: 'campaign websites',
  customDomains: 'custom domains',
  buildsPerMonth: 'builds a month',
  llmBudgetUsdPerMonth: 'AI budget a month',
  storageBytes: 'media storage',
};
export const FEATURE_LABELS: Record<FeatureKey, string> = {
  crmSync: 'Salesforce and HubSpot sync',
  photoCutouts: 'photo cut-outs',
  whiteLabel: 'white label',
  childOrgs: 'organizations under yours',
  // B12 / BILL-20: platform staff building a new section a site addition needs.
  customComponents: 'new sections built for your site',
};

export interface PlanInfo {
  key: string;
  name: string;
  priceUsdMonthly: number | null;
  selfServe: boolean;
  active: boolean;
  sortOrder: number;
  limits: Limits;
  features: Features;
}

export interface Pool {
  /**
   * Whose month counts against the pool: the payer and every org billed through it,
   * deleted ones included (what they spent while paid for stays spent).
   */
  orgIds: string[];
  /** The live orgs sharing it, the payer included. */
  members: number;
  buildsPerMonth: number | null;
  llmBudgetUsdPerMonth: number | null;
}

export interface Entitlements {
  organizationId: string;
  /** Whose plan and standing apply: the org itself, or the ancestor billing it. */
  payerOrgId: string;
  plan: Pick<PlanInfo, 'key' | 'name' | 'priceUsdMonthly' | 'selfServe'>;
  status: BillingStatus;
  standing: Standing;
  /** Payment is enforced (`billing.enforce`); with it off a lapsed org is only logged. */
  enforce: boolean;
  limits: Limits;
  features: Features;
  /** Set when the org is billed through a payer: the pooled builds and budget. */
  pool: Pool | null;
  compedUntil: Date | null;
  graceEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  pendingPlanKey: string | null;
  /** The org has no account row and reads `billing.defaultPlan`. */
  defaulted: boolean;
  /**
   * B13 (`planEnded`): the plan named is no longer paid for or given (cancelled, unpaid past its
   * grace, or an arranged plan past its date). It gives no paid features and the cheapest
   * self-serve plan's limits.
   */
  ended: boolean;
}

const isLimit = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);

/** A plan's limits; a missing or malformed one is 0 (fail closed). */
export function parseLimits(json: unknown, planKey: string): Limits {
  const v = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const out = {} as Limits;
  for (const k of LIMIT_KEYS) {
    if (k in v && isLimit(v[k])) out[k] = v[k] as number | null;
    else {
      logger.error('Billing plan has a malformed limit', 'billing', { planKey, limit: k });
      out[k] = 0;
    }
  }
  return out;
}

/** A plan's features; anything but `true` is off. */
export function parseFeatures(json: unknown): Features {
  const v = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const out = {} as Features;
  for (const k of FEATURE_KEYS) out[k] = v[k] === true;
  return out;
}

/** Partial limits from an override: only well-formed keys count. */
export function partialLimits(json: unknown): Partial<Limits> {
  const v = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const out: Partial<Limits> = {};
  for (const k of LIMIT_KEYS) if (k in v && isLimit(v[k])) out[k] = v[k] as number | null;
  return out;
}

export function partialFeatures(json: unknown): Partial<Features> {
  const v = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const out: Partial<Features> = {};
  for (const k of FEATURE_KEYS) if (typeof v[k] === 'boolean') out[k] = v[k] as boolean;
  return out;
}

export function toPlanInfo(p: BillingPlan): PlanInfo {
  return {
    key: p.key,
    name: p.name,
    priceUsdMonthly: p.priceUsdMonthly,
    selfServe: p.selfServe,
    active: p.active,
    sortOrder: p.sortOrder,
    limits: parseLimits(p.limits, p.key),
    features: parseFeatures(p.features),
  };
}

const PLAN_TTL_MS = 30_000;
let planCache: { at: number; plans: Map<string, PlanInfo> } | null = null;

/**
 * The plan catalogue, cached for 30 seconds per server instance. An admin edit
 * clears the cache of the instance that made it; others see it within 30 seconds.
 */
export async function billingPlans(): Promise<Map<string, PlanInfo>> {
  if (planCache && Date.now() - planCache.at < PLAN_TTL_MS) return planCache.plans;
  const rows = await prisma.billingPlan.findMany({ orderBy: { sortOrder: 'asc' } });
  const plans = new Map(rows.map((r) => [r.key, toPlanInfo(r)]));
  planCache = { at: Date.now(), plans };
  return plans;
}

export function clearPlanCache(): void {
  planCache = null;
}

export interface BillingConfig {
  enforce: boolean;
  /** Always Free (B14): kept so callers name the plan an org without an account reads. */
  defaultPlan: typeof FREE_PLAN;
}

/**
 * The switch: enforce is on only for a JSON true. B14: new organizations always start on Free;
 * a stored `billing.defaultPlan` naming anything else is ignored and logged, so an old row or a
 * hand edit never gives every new org a plan it has not paid for.
 */
/** A stray default is logged once per process, not on every check that reads the switches. */
let strayDefaultLogged = false;
export function resetStrayDefaultLogForTests(): void {
  strayDefaultLogged = false;
}

export async function billingConfig(): Promise<BillingConfig> {
  const rows = await prisma.systemConfig.findMany({ where: { key: { in: [ENFORCE_KEY, DEFAULT_PLAN_KEY] } } });
  const value = (key: string) => rows.find((r) => r.key === key)?.value;
  const stored = value(DEFAULT_PLAN_KEY);
  if (stored !== undefined && stored !== FREE_PLAN && !strayDefaultLogged) {
    strayDefaultLogged = true;
    logger.error('billing.defaultPlan is not free; new organizations start on Free regardless', 'billing', { defaultPlan: stored });
  }
  return { enforce: value(ENFORCE_KEY) === true, defaultPlan: FREE_PLAN };
}

const GOOD: BillingStatus[] = ['ACTIVE', 'TRIALING'];

/**
 * good: paid, comped, or on Free (B14: nothing is owed; what Free leaves out is refused as
 * `free_plan`); grace: not paid, but inside a grace period; lapsed: none of these.
 */
export function standingOf(
  a: Pick<BillingAccount, 'planKey' | 'status' | 'compedUntil' | 'graceEndsAt'>,
  now = new Date(),
): Standing {
  if (a.planKey === FREE_PLAN) return 'good';
  if (GOOD.includes(a.status)) return 'good';
  if (a.status === 'COMPED' && (!a.compedUntil || a.compedUntil > now)) return 'good';
  if (a.graceEndsAt && a.graceEndsAt > now) return 'grace';
  return 'lapsed';
}

type AccountFields = Pick<
  BillingAccount,
  | 'organizationId'
  | 'planKey'
  | 'status'
  | 'compedUntil'
  | 'graceEndsAt'
  | 'billedByOrgId'
  | 'currentPeriodEnd'
  | 'cancelAtPeriodEnd'
  | 'pendingPlanKey'
  | 'stripeSubscriptionId'
>;

const ACCOUNT_SELECT = {
  organizationId: true,
  planKey: true,
  status: true,
  compedUntil: true,
  graceEndsAt: true,
  billedByOrgId: true,
  currentPeriodEnd: true,
  cancelAtPeriodEnd: true,
  pendingPlanKey: true,
  stripeSubscriptionId: true,
} as const;

/** The account for an org without a row: the default plan (Free), not paid for. */
export function defaultAccount(organizationId: string, cfg: BillingConfig): AccountFields {
  return {
    organizationId,
    planKey: cfg.defaultPlan,
    status: 'NONE',
    compedUntil: null,
    graceEndsAt: null,
    billedByOrgId: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    pendingPlanKey: null,
    stripeSubscriptionId: null,
  };
}

/**
 * B13: the plan the account names is no longer being paid for or given, once any grace has run
 * out (B4: full service until then):
 * - the subscription was cancelled (or its customer deleted);
 * - a Stripe subscription went unpaid (past due or unpaid, whatever Stripe's "if all retries
 *   fail" setting does next), so letting renewals fail is no way to keep a plan; `invoice.paid`
 *   makes it ACTIVE and restores everything at once;
 * - a plan our team arranged until a date is past it;
 * - a paid plan never paid for (`NONE` on any plan but Free, e.g. a row from the old paid default):
 *   naming a plan gives nothing that paying for it would.
 */
export function planEnded(a: Pick<AccountFields, 'planKey' | 'status' | 'compedUntil' | 'graceEndsAt' | 'stripeSubscriptionId'>, now = new Date()): boolean {
  if (standingOf(a, now) !== 'lapsed') return false;
  return (
    a.status === 'CANCELED' ||
    !!a.stripeSubscriptionId ||
    (a.status === 'COMPED' && a.compedUntil !== null) ||
    (a.status === 'NONE' && a.planKey !== FREE_PLAN)
  );
}

/**
 * The payer named on an account counts only while it is a live ancestor of the
 * org and is not itself billed through someone else (one hop, no chains). Inside a
 * transaction, pass its client (`db`): one connection per function means a read outside it waits on it.
 */
export async function validPayer(orgId: string, payerOrgId: string, db: Pick<typeof prisma, 'organization' | 'organizationAncestry'> = prisma): Promise<boolean> {
  if (payerOrgId === orgId) return false;
  const [ancestor, payer] = await Promise.all([
    isAncestor(payerOrgId, orgId, db),
    db.organization.findUnique({
      where: { id: payerOrgId },
      select: { deletedAt: true, billingAccount: { select: { billedByOrgId: true } } },
    }),
  ]);
  return ancestor && !!payer && !payer.deletedAt && !payer.billingAccount?.billedByOrgId;
}

/**
 * The orgs billed through a payer whose link still holds: the org is not deleted
 * and the payer is still above it. A stale link counts for nobody: the org falls
 * back to its own account (validPayer) and leaves the payer's pool.
 */
/** How many orgs one payer may pay for (bill_through refuses past it), so the pool's list is whole. */
export const MAX_BILLED_THROUGH = 2000;

export async function billedThrough(payerOrgId: string): Promise<string[]> {
  return (await poolMembers(payerOrgId)).live;
}

/**
 * The orgs billed through a payer and still below it: the live ones share its pool;
 * those deleted this month share nothing more, but their month still counts against it
 * (one deleted earlier has nothing this month). Live ones are capped at MAX_BILLED_THROUGH.
 */
export async function poolMembers(payerOrgId: string, now = new Date()): Promise<{ live: string[]; deleted: string[] }> {
  const below = { ancestors: { some: { ancestorId: payerOrgId, depth: { gt: 0 } } } };
  // Two lists, so a month with many deletions can never crowd live members out.
  const [live, deleted] = await Promise.all(
    [{ deletedAt: null }, { deletedAt: { gte: monthStart(now) } }].map((when) =>
      prisma.billingAccount.findMany({
        where: { billedByOrgId: payerOrgId, organization: { ...below, ...when } },
        select: { organizationId: true },
        orderBy: { organizationId: 'asc' },
        take: MAX_BILLED_THROUGH,
      }),
    ),
  );
  return { live: live.map((r) => r.organizationId), deleted: deleted.map((r) => r.organizationId) };
}

function activeOverrides<T extends { expiresAt: Date | null; revokedAt: Date | null }>(rows: T[], now: Date): T[] {
  return rows.filter((o) => !o.revokedAt && (!o.expiresAt || o.expiresAt > now));
}

function applyOverrides(
  limits: Limits,
  features: Features,
  overrides: Array<{ limits: unknown; features: unknown }>,
): { limits: Limits; features: Features } {
  const l = { ...limits };
  const f = { ...features };
  for (const o of overrides) {
    Object.assign(l, partialLimits(o.limits));
    Object.assign(f, partialFeatures(o.features));
  }
  return { limits: l, features: f };
}

const NO_LIMITS: Limits = { sites: 0, customDomains: 0, buildsPerMonth: 0, llmBudgetUsdPerMonth: 0, storageBytes: 0 };
const NO_FEATURES: Features = { crmSync: false, photoCutouts: false, whiteLabel: false, childOrgs: false, customComponents: false };

export async function entitlements(organizationId: string, now = new Date()): Promise<Entitlements> {
  const [own, cfg, plans, overrideRows] = await Promise.all([
    prisma.billingAccount.findUnique({ where: { organizationId }, select: ACCOUNT_SELECT }),
    billingConfig(),
    billingPlans(),
    prisma.billingOverride.findMany({
      where: { organizationId, revokedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { limits: true, features: true, expiresAt: true, revokedAt: true },
    }),
  ]);
  const self = own ?? defaultAccount(organizationId, cfg);

  // The payer: an ancestor billing this org, only while that link is still valid.
  let payer: AccountFields = self;
  let pooled = false;
  if (self.billedByOrgId) {
    if (await validPayer(organizationId, self.billedByOrgId)) {
      const payerAccount = await prisma.billingAccount.findUnique({ where: { organizationId: self.billedByOrgId }, select: ACCOUNT_SELECT });
      payer = payerAccount ?? defaultAccount(self.billedByOrgId, cfg);
      pooled = true;
    } else {
      logger.warn('Billing payer link is no longer valid; using the org’s own account', 'billing', {
        organizationId,
        payerOrgId: self.billedByOrgId,
      });
    }
  }
  // B6: the pool is the payer and every org validly billed through it. The payer's
  // own work is checked against it too, not only the orgs it pays for.
  // Not pooled: the org's own roster (an org whose own link went stale is on its own account).
  const roster = await poolMembers(pooled ? payer.organizationId : organizationId, now);
  const members = roster.live;
  // An org that paid for others this month keeps its pool after the last of them leaves, so
  // the month they spent (carried to it as "member") still counts against it (B6).
  const isPayer =
    !pooled &&
    (members.length + roster.deleted.length > 0 ||
      !!(await prisma.billingUsageCarry.findFirst({ where: { organizationId, month: monthKey(now), kind: 'member' }, select: { month: true } })));

  const plan = plans.get(payer.planKey);
  if (!plan) logger.error('Billing plan not found; nothing is allowed', 'billing', { organizationId, planKey: payer.planKey });
  // B13: a plan that ended keeps nothing it was paid for. Sites and domains over the limits keep
  // serving (the limits only stop adding more).
  const ended = planEnded(payer, now);
  const base = !plan ? { limits: NO_LIMITS, features: NO_FEATURES } : ended ? { limits: endedLimits(plans, plan), features: NO_FEATURES } : { limits: plan.limits, features: plan.features };
  // An org billed through gets the payer's plan as its own share, with its own
  // overrides on top (to cap or raise that one org); the pool caps them all.
  const { limits, features } = applyOverrides(base.limits, base.features, activeOverrides(overrideRows, now));

  let pool: Pool | null = null;
  if (isPayer) {
    pool = {
      orgIds: [organizationId, ...members, ...roster.deleted],
      members: 1 + members.length,
      buildsPerMonth: limits.buildsPerMonth,
      llmBudgetUsdPerMonth: limits.llmBudgetUsdPerMonth,
    };
  } else if (pooled) {
    // The pool's size is the payer's plan with the payer's own overrides.
    const payerOverrides = await prisma.billingOverride.findMany({
      where: { organizationId: payer.organizationId, revokedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { limits: true, features: true, expiresAt: true, revokedAt: true },
    });
    const sized = applyOverrides(base.limits, base.features, activeOverrides(payerOverrides, now));
    const live = members.includes(organizationId) ? members : [...members, organizationId];
    pool = {
      orgIds: [payer.organizationId, ...live, ...roster.deleted],
      members: 1 + live.length,
      buildsPerMonth: sized.limits.buildsPerMonth,
      llmBudgetUsdPerMonth: sized.limits.llmBudgetUsdPerMonth,
    };
  }

  return {
    organizationId,
    payerOrgId: payer.organizationId,
    plan: plan
      ? { key: plan.key, name: plan.name, priceUsdMonthly: plan.priceUsdMonthly, selfServe: plan.selfServe }
      : { key: payer.planKey, name: payer.planKey, priceUsdMonthly: null, selfServe: false },
    status: payer.status,
    standing: standingOf(payer, now),
    enforce: cfg.enforce,
    limits,
    features,
    pool,
    compedUntil: payer.compedUntil,
    graceEndsAt: payer.graceEndsAt,
    currentPeriodEnd: payer.currentPeriodEnd,
    cancelAtPeriodEnd: payer.cancelAtPeriodEnd,
    pendingPlanKey: payer.pendingPlanKey,
    defaulted: !own,
    ended,
  };
}

/**
 * B13: what an ended plan allows: the cheapest priced, active self-serve plan's limits (Starter).
 * With none on sale, nothing more can be added, but existing sites can still be rebuilt within
 * the ended plan's own build quota (B5).
 */
function endedLimits(plans: Map<string, PlanInfo>, ended: PlanInfo): Limits {
  let floor: PlanInfo | null = null;
  for (const p of plans.values()) {
    if (!p.active || !p.selfServe || p.key === FREE_PLAN || !p.priceUsdMonthly) continue;
    if (!floor || p.priceUsdMonthly < (floor.priceUsdMonthly as number)) floor = p;
  }
  return floor ? floor.limits : { ...NO_LIMITS, buildsPerMonth: ended.limits.buildsPerMonth };
}

// ─── Guards ──────────────────────────────────────────────────────────────────

export type BillingRefusalReason = 'billing_lapsed' | 'free_plan' | 'plan_feature' | 'plan_limit';

export interface BillingRefusal {
  ok: false;
  status: 402;
  reason: BillingRefusalReason;
  error: string;
  upgrade?: { feature?: FeatureKey; limit?: LimitKey; needs: string | null };
  /** The plan is a payer's (B6): only that organization can change it. */
  billedThrough?: true;
}

const payerFlag = (ent: Entitlements): { billedThrough?: true } => (ent.payerOrgId !== ent.organizationId ? { billedThrough: true } : {});

/** The cheapest active plan above the org's own (never Free) that passes the test. */
async function planThatAllows(current: string | null, test: (p: PlanInfo) => boolean): Promise<string | null> {
  const plans = await billingPlans();
  // Only an upgrade helps: the org's own plan may have its figures lowered by an override,
  // and a cheaper plan is a downgrade even when its plain figure is higher. An ended plan
  // (null) has no floor: any plan is a step up from it.
  const floor = current === null ? -Infinity : (plans.get(current)?.sortOrder ?? -Infinity);
  for (const p of plans.values()) if (p.active && p.key !== FREE_PLAN && p.sortOrder > floor && test(p)) return p.key;
  return null;
}

/** B14: the org's plan is Free (its own, or its payer's): drafts only. */
export const onFreePlan = (ent: Pick<Entitlements, 'plan'>): boolean => ent.plan.key === FREE_PLAN;

/**
 * B14: Free never builds, runs AI or publishes, enforced or not (like any plan's limits): the
 * refusal names the cheapest plan sold online.
 */
export async function requireNotFree(ent: Entitlements, action: string): Promise<BillingRefusal | null> {
  const refusal = await freeRefusal(ent, action);
  if (refusal) logger.info('Billing refused: Free plan', 'billing', { organizationId: ent.organizationId, action });
  return refusal;
}

/**
 * The refusal Free would give, without logging it: for screens that ask ahead (the build panel
 * polls), which refuse nothing themselves.
 */
export async function freeRefusal(ent: Entitlements, action: string): Promise<BillingRefusal | null> {
  if (!onFreePlan(ent)) return null;
  const needs = await planThatAllows(FREE_PLAN, (p) => p.selfServe && !!p.priceUsdMonthly);
  const billedThrough = ent.payerOrgId !== ent.organizationId;
  return {
    ok: false,
    status: 402,
    reason: 'free_plan',
    upgrade: { needs },
    ...payerFlag(ent),
    error: billedThrough
      ? `The organization that pays for yours is on the Free plan, which is for drafts: ${FREE_ACTIONS[action] ?? 'this'} needs a paid plan.`
      : `You’re on the Free plan, which is for drafts: ${FREE_ACTIONS[action] ?? 'this'} needs a paid plan.`,
  };
}

/** What Free refuses, in the refusal's words. */
const FREE_ACTIONS: Record<string, string> = {
  build: 'building your site',
  'editor AI': 'writing with AI',
  'photo cut-out': 'making a photo cut-out',
  'addition preview': 'previewing a site addition',
  publish: 'publishing',
};

/**
 * Work that costs money (builds, AI, cut-outs) needs a paid plan (B14: never Free) and good
 * or grace standing once payment is enforced. With enforcement off, a lapsed org is logged
 * and allowed; Free is refused either way.
 */
export async function requirePaidStanding(ent: Entitlements, action: string): Promise<BillingRefusal | null> {
  const free = await requireNotFree(ent, action);
  if (free) return free;
  if (ent.standing !== 'lapsed') return null;
  if (!ent.enforce) {
    logger.info('Billing would refuse: not paid', 'billing', { organizationId: ent.organizationId, action, status: ent.status });
    return null;
  }
  const billedThrough = ent.payerOrgId !== ent.organizationId;
  return {
    ok: false,
    status: 402,
    reason: 'billing_lapsed',
    ...payerFlag(ent),
    error: billedThrough
      ? 'The organization that pays for yours has no active plan, so new builds and AI actions are paused. Your sites stay live.'
      : 'Your organization has no active plan, so new builds and AI actions are paused. Your sites stay live.',
  };
}

export async function requireFeature(ent: Entitlements, feature: FeatureKey): Promise<BillingRefusal | null> {
  if (ent.features[feature]) return null;
  const needs = await planThatAllows(ent.ended ? null : ent.plan.key, (p) => p.features[feature]);
  return {
    ok: false,
    status: 402,
    reason: 'plan_feature',
    error: ent.ended
      ? `Your ${ent.plan.name} plan has ended, so ${FEATURE_LABELS[feature]} isn’t included.`
      : `Your ${ent.plan.name} plan doesn’t include ${FEATURE_LABELS[feature]}.`,
    upgrade: { feature, needs },
    ...payerFlag(ent),
  };
}

/** Refuses when `used + adding` would pass the limit (null is unlimited). */
export async function requireLimit(ent: Entitlements, limit: LimitKey, used: number, adding = 1): Promise<BillingRefusal | null> {
  const max = ent.limits[limit];
  if (max === null || used + adding <= max) return null;
  const needs = await planThatAllows(ent.ended ? null : ent.plan.key, (p) => p.limits[limit] === null || (p.limits[limit] as number) >= used + adding);
  return {
    ok: false,
    status: 402,
    reason: 'plan_limit',
    error: ent.ended
      ? `Your ${ent.plan.name} plan has ended, and this would go past what an organization without a plan can have.`
      : max === 0
        ? `Your ${ent.plan.name} plan doesn’t include ${LIMIT_LABELS[limit]}.`
        : `Your ${ent.plan.name} plan allows ${limit === 'storageBytes' ? formatGb(max) : max} ${max === 1 ? LIMIT_ONE[limit] : LIMIT_LABELS[limit]}, and this would go past it.`,
    upgrade: { limit, needs },
    ...payerFlag(ent),
  };
}

/** A limit of exactly one, in words. */
const LIMIT_ONE: Record<LimitKey, string> = {
  sites: 'campaign website',
  customDomains: 'custom domain',
  buildsPerMonth: 'build a month',
  llmBudgetUsdPerMonth: 'AI budget a month',
  storageBytes: 'media storage',
};

function formatGb(bytes: number): string {
  return `${Math.round((bytes / 1024 ** 3) * 10) / 10} GB of`;
}

/** The JSON body of a billing refusal. */
export function billingRefusalBody(r: BillingRefusal) {
  return { error: r.error, reason: r.reason, ...(r.upgrade ? { upgrade: r.upgrade } : {}), ...(r.billedThrough ? { billedThrough: true } : {}) };
}
