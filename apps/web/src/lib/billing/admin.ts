/**
 * BILL-6 (docs/BILLING_PLAN.md): what a system admin can change about one org's
 * billing. Each action is validated here and audited by the route. None of them
 * touches Stripe: an org paying through Stripe has its plan changed there.
 */
import type { BillingAccount, CompReason, Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { isAncestor } from '@/lib/ancestry';
import { lockBillingLinks, moveLink } from '@/lib/billing/links';
import {
  billedThrough,
  billingConfig,
  billingPlans,
  clearPlanCache,
  MAX_BILLED_THROUGH,
  FEATURE_KEYS,
  FREE_PLAN,
  LIMIT_KEYS,
  validPayer,
  type Features,
  type Limits,
} from '@/lib/billing/entitlements';

export const COMP_REASONS: CompReason[] = ['SALES_CONTRACT', 'SERVICE_CREDIT', 'INTERNAL_TEST'];
export const ADMIN_BILLING_ACTIONS = ['set_comp', 'set_fec', 'add_override', 'revoke_override', 'bill_through', 'extend_grace'] as const;
const FEC_ID = /^C\d{8}$/;
const DAY = 86_400_000;

/**
 * B9: a sign-off covers one arrangement. Whenever a federal committee is given an arranged
 * plan (its own comp, or a comped payer's), or a comped org starts
 * paying for one, counsel signs off on that change; an earlier sign-off is never reused.
 */
/** The status an org's billing has: its account's, or the default plan's with no row yet. */
async function effectiveStatus(organizationId: string, db: Prisma.TransactionClient = prisma): Promise<string> {
  const row = await db.billingAccount.findUnique({ where: { organizationId }, select: { status: true } });
  // No row: the default plan (Free), never arranged.
  return row ? row.status : 'NONE';
}

/** Whether a new FEC id on this org needs counsel's sign-off: its plan, or its payer's, is arranged. */
export async function fecSignOffNeeded(organizationId: string, account: BillingAccount | null): Promise<boolean> {
  if (!account) return false;
  if (account.status === 'COMPED') return true;
  if (account.billedByOrgId && (await validPayer(organizationId, account.billedByOrgId))) {
    return (await effectiveStatus(account.billedByOrgId)) === 'COMPED';
  }
  return false;
}

/** The federal committees an org pays for: a comp for it reaches them. */
async function federalMembers(organizationId: string): Promise<number> {
  const members = await billedThrough(organizationId);
  return members.length ? prisma.billingAccount.count({ where: { organizationId: { in: members }, fecCommitteeId: { not: null } } }) : 0;
}

/**
 * For the admin tab: where a B9 sign-off will be asked for. `comp`: arranging a plan for
 * this org (it, or an org it pays for, is a federal committee). `fec`: giving it a new
 * committee id. `payers`: the orgs above on an arranged plan, which would need one if
 * this federal committee were billed through them.
 */
export async function signOffState(
  organizationId: string,
  account: BillingAccount | null,
  ancestorIds: string[],
): Promise<{ comp: boolean; fec: boolean; payers: string[] }> {
  const payers: string[] = [];
  if (account?.fecCommitteeId) {
    for (const id of ancestorIds) if ((await effectiveStatus(id)) === 'COMPED') payers.push(id);
  }
  return {
    comp: !!account?.fecCommitteeId || (await federalMembers(organizationId)) > 0,
    fec: await fecSignOffNeeded(organizationId, account),
    payers,
  };
}
/** Stripe statuses during which the org is paying (or trying to) through Stripe. */
const LIVE_STRIPE = ['ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID', 'INCOMPLETE'];

export type AdminBillingResult =
  | { ok: true; changes: Record<string, unknown> }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string): AdminBillingResult => ({ ok: false, status, error });

type Body = Record<string, unknown>;
export const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/**
 * A date in the future, no later than the end (UTC) of the day `maxDays` from now;
 * null when absent; 'bad' when malformed. Forms send the end of the chosen day.
 */
function futureDate(v: unknown, now: Date, maxDays: number): Date | null | 'bad' {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string') return 'bad';
  const d = new Date(v);
  const last = new Date(now.getTime() + maxDays * DAY);
  last.setUTCHours(23, 59, 59, 999);
  if (Number.isNaN(d.getTime()) || d <= now || d > last) return 'bad';
  return d;
}

export function hasLiveStripe(a: Pick<BillingAccount, 'stripeSubscriptionId' | 'status'> | null): boolean {
  return !!a?.stripeSubscriptionId && LIVE_STRIPE.includes(a.status);
}

/** The org's account, created from the default plan the first time an admin touches it. */
export async function ensureAccount(organizationId: string, db: Prisma.TransactionClient = prisma): Promise<BillingAccount> {
  const existing = await db.billingAccount.findUnique({ where: { organizationId } });
  if (existing) return existing;
  const cfg = await billingConfig();
  return db.billingAccount.upsert({
    where: { organizationId },
    create: { organizationId, planKey: cfg.defaultPlan, status: 'NONE' },
    update: {},
  });
}

/** While an organization above pays, the org's own plan and grace do nothing: say so. */
async function refuseIfBilledThrough(organizationId: string, account: BillingAccount): Promise<AdminBillingResult | null> {
  if (account.billedByOrgId && (await validPayer(organizationId, account.billedByOrgId))) {
    return fail(409, 'An organization above pays for this one, so its plan and grace apply here. Change the payer’s, or stop billing through it first.');
  }
  return null;
}

/**
 * Partial limits from an admin: known keys only, each a number of 0 or more (whole,
 * except the AI budget) or the word "unlimited". A bare null is refused, so a value
 * a form failed to read never becomes unlimited by accident.
 */
export function parseLimitInput(v: unknown, { complete }: { complete: boolean }): Partial<Limits> | string {
  if (v === undefined || v === null) return complete ? 'limits are required' : {};
  if (typeof v !== 'object' || Array.isArray(v)) return 'limits must be an object';
  const out: Partial<Limits> = {};
  for (const [k, val] of Object.entries(v as Body)) {
    if (!(LIMIT_KEYS as readonly string[]).includes(k)) return `Unknown limit ${k.slice(0, 40)}`;
    if (val === 'unlimited') {
      out[k as keyof Limits] = null;
      continue;
    }
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || (k !== 'llmBudgetUsdPerMonth' && !Number.isInteger(val))) {
      return `${k} must be ${k === 'llmBudgetUsdPerMonth' ? 'a number' : 'a whole number'} of 0 or more, or "unlimited"`;
    }
    out[k as keyof Limits] = val;
  }
  if (complete && LIMIT_KEYS.some((k) => !(k in out))) return `limits must set every one of ${LIMIT_KEYS.join(', ')}`;
  return out;
}

export function parseFeatureInput(v: unknown, { complete }: { complete: boolean }): Partial<Features> | string {
  if (v === undefined || v === null) return complete ? 'features are required' : {};
  if (typeof v !== 'object' || Array.isArray(v)) return 'features must be an object';
  const out: Partial<Features> = {};
  for (const [k, val] of Object.entries(v as Body)) {
    if (!(FEATURE_KEYS as readonly string[]).includes(k)) return `Unknown feature ${k.slice(0, 40)}`;
    if (typeof val !== 'boolean') return `${k} must be true or false`;
    out[k as keyof Features] = val;
  }
  if (complete && FEATURE_KEYS.some((k) => !(k in out))) return `features must set every one of ${FEATURE_KEYS.join(', ')}`;
  return out;
}

export async function applyAdminBillingAction(
  organizationId: string,
  body: Body,
  adminUserId: string,
  now = new Date(),
): Promise<AdminBillingResult> {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true, deletedAt: true } });
  if (!org) return fail(404, 'Organization not found');
  if (org.deletedAt) return fail(409, 'This organization is deleted');

  switch (body.action) {
    case 'set_comp': {
      const planKey = text(body.planKey, 40);
      const reason = body.reason as CompReason;
      const note = text(body.note, 500);
      if (!planKey) return fail(400, 'planKey is required');
      // B14: Free is where organizations start, not an arrangement.
      if (planKey === FREE_PLAN) return fail(400, 'Free isn’t arranged: an organization is on it until it has a plan');
      if (!COMP_REASONS.includes(reason)) return fail(400, `reason must be one of ${COMP_REASONS.join(', ')}`);
      if (!note) return fail(400, 'A note saying why is required');
      const until = futureDate(body.until, now, 3 * 366);
      if (until === 'bad') return fail(400, 'until must be a date in the next three years, or empty for no end');
      const plan = await prisma.billingPlan.findUnique({ where: { key: planKey }, select: { active: true } });
      const account = await ensureAccount(organizationId);
      // A retired plan takes no one new, but an org already on it can keep it while its arrangement changes.
      if (!plan || (!plan.active && planKey !== account.planKey)) return fail(400, 'Unknown or inactive plan');
      const through = await refuseIfBilledThrough(organizationId, account);
      if (through) return through;
      if (hasLiveStripe(account)) {
        return fail(409, 'This organization pays through Stripe. Change its plan there, or cancel its subscription first.');
      }
      const approvedBy = text(body.approvedBy, 200);
      if (account.fecCommitteeId && !approvedBy) {
        return fail(422, 'This organization is a federal committee: record who at counsel signed off on the comp.');
      }
      // The comp reaches every org it pays for too (B6): a federal committee among them needs the sign-off.
      if (!approvedBy && (await federalMembers(organizationId)) > 0) {
        return fail(422, 'This organization pays for a federal committee: record who at counsel signed off on the comp.');
      }
      const data: Prisma.BillingAccountUpdateInput = {
        plan: { connect: { key: planKey } },
        status: 'COMPED',
        compReason: reason,
        compedUntil: until,
        compApprovedBy: approvedBy,
        compApprovedAt: approvedBy ? now : null,
        graceEndsAt: null,
      };
      await prisma.billingAccount.update({ where: { organizationId }, data });
      return {
        ok: true,
        changes: {
          planKey,
          status: 'COMPED',
          compReason: reason,
          compedUntil: until?.toISOString() ?? null,
          compApprovedBy: approvedBy,
          note,
          previous: { planKey: account.planKey, status: account.status, compReason: account.compReason, compedUntil: account.compedUntil?.toISOString() ?? null },
        },
      };
    }

    case 'set_fec': {
      const raw = body.fecCommitteeId;
      const fecCommitteeId = raw === null || raw === '' ? null : text(raw, 20)?.toUpperCase() ?? 'bad';
      if (fecCommitteeId !== null && !FEC_ID.test(fecCommitteeId)) return fail(400, 'An FEC committee id is C followed by 8 digits');
      const account = await ensureAccount(organizationId);
      // B9: a comp for a federal committee needs counsel's sign-off, also when the id comes after the
      // comp, and when the comp is its payer's.
      const approvedBy = text(body.approvedBy, 200);
      const needsSignOff = fecCommitteeId !== null && fecCommitteeId !== account.fecCommitteeId && (await fecSignOffNeeded(organizationId, account));
      if (needsSignOff && !approvedBy) {
        return fail(422, 'This organization’s plan is arranged with our team (its own or its payer’s): record who at counsel signed off on it for a federal committee.');
      }
      await prisma.billingAccount.update({
        where: { organizationId },
        // The sign-off goes on the account only for the org's own comp; for a payer's arrangement
        // it is in the audit record (changes), never over the org's own comp sign-off.
        data: { fecCommitteeId, ...(needsSignOff && account.status === 'COMPED' ? { compApprovedBy: approvedBy, compApprovedAt: now } : {}) },
      });
      return { ok: true, changes: { fecCommitteeId, previous: account.fecCommitteeId, ...(needsSignOff ? { compApprovedBy: approvedBy } : {}) } };
    }

    case 'add_override': {
      const limits = parseLimitInput(body.limits, { complete: false });
      if (typeof limits === 'string') return fail(400, limits);
      const features = parseFeatureInput(body.features, { complete: false });
      if (typeof features === 'string') return fail(400, features);
      if (!Object.keys(limits).length && !Object.keys(features).length) return fail(400, 'An override must change at least one limit or feature');
      const reason = text(body.reason, 500);
      if (!reason) return fail(400, 'A reason is required');
      const expiresAt = futureDate(body.expiresAt, now, 3 * 366);
      if (expiresAt === 'bad') return fail(400, 'expiresAt must be a date in the next three years, or empty for no end');
      // An AI budget beyond every plan's (unlimited, or above the largest) must end: it is real model spend.
      if (!expiresAt && limits.llmBudgetUsdPerMonth !== undefined) {
        const budgets = [...(await billingPlans()).values()].filter((p) => p.active).map((p) => p.limits.llmBudgetUsdPerMonth);
        const largest = budgets.includes(null) ? Infinity : Math.max(0, ...(budgets as number[]));
        const asked = limits.llmBudgetUsdPerMonth;
        if (asked === null || asked > largest) return fail(400, 'An AI budget above every plan’s needs an end date');
      }
      const row = await prisma.billingOverride.create({
        data: {
          organizationId,
          limits: Object.keys(limits).length ? (limits as Prisma.InputJsonValue) : undefined,
          features: Object.keys(features).length ? (features as Prisma.InputJsonValue) : undefined,
          reason,
          expiresAt,
          grantedById: adminUserId,
        },
        select: { id: true },
      });
      return { ok: true, changes: { overrideId: row.id, limits, features, reason, expiresAt: expiresAt?.toISOString() ?? null } };
    }

    case 'revoke_override': {
      const overrideId = text(body.overrideId, 64);
      const reason = text(body.reason, 500);
      if (!overrideId || !reason) return fail(400, 'overrideId and a reason are required');
      // Conditional on the org and on not being revoked, so another org's override is simply not found.
      const { count } = await prisma.billingOverride.updateMany({
        where: { id: overrideId, organizationId, revokedAt: null },
        data: { revokedAt: now, revokedById: adminUserId },
      });
      if (count !== 1) return fail(404, 'No such active override on this organization');
      return { ok: true, changes: { overrideId, reason } };
    }

    case 'bill_through': {
      const reason = text(body.reason, 500);
      if (!reason) return fail(400, 'A reason is required');
      const payerOrgId = body.payerOrgId === null || body.payerOrgId === '' ? null : text(body.payerOrgId, 64);
      if (body.payerOrgId !== null && body.payerOrgId !== '' && !payerOrgId) return fail(400, 'payerOrgId must be an organization id or null');
      if (payerOrgId === organizationId) return fail(400, 'An organization cannot pay for itself this way');
      if (payerOrgId && !(await isAncestor(payerOrgId, organizationId))) return fail(400, 'The payer must be an organization above this one');
      // The checks and the write hold one lock, so two admins cannot make A→B and B→C at once.
      const approvedBy = text(body.approvedBy, 200);
      return prisma.$transaction(async (tx) => {
        await lockBillingLinks(tx);
        const account = await ensureAccount(organizationId, tx);
        // What it spent under its current payer stays in that payer's month (B6). Carried even
        // when the link went stale and has not been settled yet: counting twice is the safe side.
        const previous = account.billedByOrgId;
        const carry = !!previous;
        if (payerOrgId === null) {
          // B4: an org its payer stops paying for gets 14 days to sort out its own plan.
          const r = await moveLink(tx, account, null, { carry, now });
          return {
            ok: true,
            changes: { billedByOrgId: null, previous, graceEndsAt: r.graceEndsAt?.toISOString() ?? null, carried: r.carried, ...(r.planKey ? { planKey: r.planKey } : {}), reason },
          } as AdminBillingResult;
        }
        if (payerOrgId === account.billedByOrgId) return fail(400, 'It is already billed through that organization');
        const [payer, billedThroughThis] = await Promise.all([
          tx.organization.findUnique({ where: { id: payerOrgId }, select: { deletedAt: true, billingAccount: { select: { billedByOrgId: true, planKey: true } } } }),
          tx.billingAccount.count({ where: { billedByOrgId: organizationId } }),
        ]);
        if (!payer || payer.deletedAt) return fail(400, 'The payer organization does not exist');
        if (payer.billingAccount?.billedByOrgId) return fail(400, 'The payer is itself billed through another organization; bill through that one');
        // B14: Free pays for nothing. Billing through it would put this org on drafts only.
        if ((payer.billingAccount?.planKey ?? FREE_PLAN) === FREE_PLAN) {
          return fail(400, 'The payer is on the Free plan, which can’t pay for another organization. It needs a paid or arranged plan first.');
        }
        if (billedThroughThis > 0) return fail(409, 'Other organizations are billed through this one; move them first');
        const payerMembers = await tx.billingAccount.count({ where: { billedByOrgId: payerOrgId, organization: { deletedAt: null } } });
        if (payerMembers >= MAX_BILLED_THROUGH) return fail(409, `An organization can pay for at most ${MAX_BILLED_THROUGH} others`);
        if (hasLiveStripe(account)) {
          return fail(409, 'This organization pays through Stripe. Cancel its subscription first, or it would pay twice.');
        }
        // B9: a federal committee paid for by a comped org gets that comp: counsel signs off on this
        // arrangement, whatever was signed for an earlier one.
        const signOff = !!account.fecCommitteeId && (await effectiveStatus(payerOrgId, tx)) === 'COMPED';
        if (signOff && !approvedBy) {
          return fail(422, 'This organization is a federal committee and the payer’s plan is arranged with our team: record who at counsel signed off.');
        }
        // Its sign-off is recorded in the audit row (changes.compApprovedBy), not on the account,
        // which keeps the sign-off of the org's own comp.
        const r = await moveLink(tx, account, payerOrgId, { carry, now });
        return {
          ok: true,
          changes: { billedByOrgId: payerOrgId, previous, carried: r.carried, ...(signOff ? { compApprovedBy: approvedBy } : {}), reason },
        } as AdminBillingResult;
      });
    }

    case 'extend_grace': {
      const reason = text(body.reason, 500);
      if (!reason) return fail(400, 'A reason is required');
      const until = futureDate(body.until, now, 90);
      if (until === null || until === 'bad') return fail(400, 'until must be a date in the next 90 days');
      // B14: Free owes nothing, so it has no grace; an org billed through a payer is answered below.
      const row = await prisma.billingAccount.findUnique({ where: { organizationId }, select: { planKey: true, billedByOrgId: true } });
      if (!row?.billedByOrgId && (row?.planKey ?? FREE_PLAN) === FREE_PLAN) {
        return fail(400, 'This organization is on the Free plan, which owes nothing: there is no grace to extend.');
      }
      const account = await ensureAccount(organizationId);
      const through = await refuseIfBilledThrough(organizationId, account);
      if (through) return through;
      await prisma.billingAccount.update({ where: { organizationId }, data: { graceEndsAt: until } });
      return { ok: true, changes: { graceEndsAt: until.toISOString(), previous: account.graceEndsAt?.toISOString() ?? null, reason } };
    }

    default:
      return fail(400, 'Unknown action');
  }
}

/** BILL-6: an edit to a plan's limits, features or availability (billing:plans). Prices change by deploy. */
export async function updatePlan(key: string, body: Body): Promise<AdminBillingResult> {
  const plan = await prisma.billingPlan.findUnique({ where: { key } });
  if (!plan) return fail(404, 'No such plan');
  const data: Prisma.BillingPlanUpdateInput = {};
  if (body.limits !== undefined) {
    const limits = parseLimitInput(body.limits, { complete: true });
    if (typeof limits === 'string') return fail(400, limits);
    data.limits = limits as Prisma.InputJsonValue;
  }
  if (body.features !== undefined) {
    const features = parseFeatureInput(body.features, { complete: true });
    if (typeof features === 'string') return fail(400, features);
    data.features = features as Prisma.InputJsonValue;
  }
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') return fail(400, 'active must be true or false');
    if (key === FREE_PLAN && body.active === false) return fail(400, 'The Free plan cannot be retired: new organizations start on it');
    data.active = body.active;
  }
  if (body.priceUsdMonthly !== undefined || body.selfServe !== undefined || body.key !== undefined) {
    return fail(400, 'Prices and self-serve plans are on /pricing and in Stripe; they change by deploy');
  }
  if (!Object.keys(data).length) return fail(400, 'Nothing to change');
  const reason = text(body.reason, 500);
  if (!reason) return fail(400, 'A reason is required');
  await prisma.billingPlan.update({ where: { key }, data });
  clearPlanCache();
  return {
    ok: true,
    changes: { key, before: { limits: plan.limits, features: plan.features, active: plan.active }, after: data, reason },
  };
}

/**
 * What the audit log keeps of a refused request: the fields that say what was
 * tried, each short. Never the raw body, which the caller controls.
 */
export function attemptSummary(body: Body): Record<string, unknown> {
  const keys = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).slice(0, 12).map((k) => k.slice(0, 40)) : undefined);
  const out: Record<string, unknown> = {};
  for (const k of ['action', 'planKey', 'reason', 'note', 'until', 'expiresAt', 'overrideId', 'payerOrgId', 'fecCommitteeId', 'approvedBy']) {
    const v = body[k];
    if (typeof v === 'string') out[k] = v.slice(0, k === 'reason' || k === 'note' ? 500 : 100);
    else if (v === null || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  if (keys(body.limits)) out.limitKeys = keys(body.limits);
  if (keys(body.features)) out.featureKeys = keys(body.features);
  return out;
}
