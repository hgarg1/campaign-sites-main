/**
 * BILL-6 / B6 (docs/BILLING_PLAN.md): who pays for whom. Every change to a payer
 * link goes through here, under one lock, so a member's month stays in its payer's
 * pool when it leaves, and an org a payer stops paying for gets its grace.
 */
import type { BillingAccount, Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { getDescendantIds } from '@/lib/ancestry';
import { carryMemberMonth } from '@/lib/billing/budget';
import { FREE_PLAN, standingOf, validPayer } from '@/lib/billing/entitlements';
import { topics } from '@/lib/live-topics';
import { publishTracked } from '@/lib/live-tracked';

/** One lock for every change to who pays for whom, so two changes cannot build a chain between them. */
export const BILLING_LINKS_LOCK = 7_310_001;
/** B4: what an org gets when its payer stops paying for it. */
export const UNLINK_GRACE_DAYS = 14;
const DAY = 86_400_000;

export async function lockBillingLinks(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BILLING_LINKS_LOCK}::bigint)`;
}

/**
 * Point an account at a new payer, or at none. Inside a transaction holding the lock.
 * The month spent under the old payer stays in its pool (`carry`: true when the old
 * link held until now). Ending the link leaves an org whose own plan has ended 14 days (B4).
 * An org whose own plan is Free (B14) never had one to fall back on: it would drop to drafts
 * at once and could no longer publish the site its payer paid for. It gets its own account on
 * the payer's plan instead, as an ended plan (`CANCELED`): full service through the same 14 days'
 * grace (B4), then ended (B13): no paid features, the ended limits, publishing and rollback kept,
 * the ended notices, and a plan to buy on its billing page. Never more than the payer had
 * (`inheritedGraceEnd`): a payer in grace passes on only what is left of it, a comp or a
 * cancelling subscription no more than it has left to run, a lapsed payer none.
 * The same goes for any org with no plan of its own (`hasNoPlanOfItsOwn`), such as one holding a
 * plan copied off an earlier payer: it takes this payer's plan, not the stale one.
 */
/**
 * An org with no plan of its own to fall back on: Free (B14), or a paid plan nobody pays for and
 * nobody arranged: one copied off an earlier payer when that link ended (`CANCELED` with no
 * subscription), or an unpaid row on a paid plan (`NONE`). A Stripe subscription, even a
 * cancelled one, and a comp are plans of its own.
 */
export function hasNoPlanOfItsOwn(a: Pick<BillingAccount, 'planKey' | 'status' | 'stripeSubscriptionId'>): boolean {
  if (a.planKey === FREE_PLAN) return true;
  return !a.stripeSubscriptionId && (a.status === 'CANCELED' || a.status === 'NONE');
}

/**
 * How long a payer's plan carries on for an org it stops paying for: B4's 14 days, but never past
 * the end of the payer's own plan: its grace, the date its comp ends, or the end of a period it
 * cancels at. A lapsed payer passes on none (`now`: ended at once, inside the notice window so the
 * `ended` notice is sent).
 */
export function inheritedGraceEnd(
  payer: Pick<BillingAccount, 'planKey' | 'status' | 'compedUntil' | 'graceEndsAt' | 'cancelAtPeriodEnd' | 'currentPeriodEnd'>,
  now: Date,
): Date {
  const fresh = new Date(now.getTime() + UNLINK_GRACE_DAYS * DAY);
  const standing = standingOf(payer, now);
  if (standing === 'lapsed') return now;
  const ends: Date[] = [fresh];
  if (standing === 'grace') {
    // Its comp or period is already over and it was given time (extend_grace, a failed renewal):
    // what is left of that time is what it has, so that is what it passes on.
    if (payer.graceEndsAt) ends.push(payer.graceEndsAt);
  } else {
    // In good standing: no further than its plan runs, a comp to its date, a subscription it is
    // cancelling to its period end (one just past, before Stripe's cancellation arrives: now).
    if (payer.status === 'COMPED' && payer.compedUntil) ends.push(payer.compedUntil);
    if (payer.cancelAtPeriodEnd && payer.currentPeriodEnd) ends.push(payer.currentPeriodEnd);
  }
  const end = ends.reduce((a, b) => (b < a ? b : a));
  return end < now ? now : end;
}

export async function moveLink(
  tx: Prisma.TransactionClient,
  account: BillingAccount,
  to: string | null,
  opts: { carry: boolean; now?: Date },
): Promise<{ graceEndsAt: Date | null; carried: { runs: number; spentUsd: number } | null; planKey: string | null }> {
  const now = opts.now ?? new Date();
  const carried = account.billedByOrgId && opts.carry ? await carryMemberMonth(tx, account.organizationId, account.billedByOrgId, now) : null;
  let graceEndsAt = account.graceEndsAt;
  let planKey: string | null = null;
  const fresh = new Date(now.getTime() + UNLINK_GRACE_DAYS * DAY);
  if (to === null && account.billedByOrgId) {
    if (hasNoPlanOfItsOwn(account)) {
      const payer = await tx.billingAccount.findUnique({
        where: { organizationId: account.billedByOrgId },
        select: { planKey: true, status: true, compedUntil: true, graceEndsAt: true, cancelAtPeriodEnd: true, currentPeriodEnd: true },
      });
      if (payer && payer.planKey !== FREE_PLAN) {
        // The payer's plan now, not whatever an earlier payer's was: never more than this payer had.
        planKey = payer.planKey;
        graceEndsAt = inheritedGraceEnd(payer, now);
      } else if (account.planKey !== FREE_PLAN) {
        // A Free payer had no plan to pass on: a stale copied plan gets no new grace. Grace it
        // already had is kept, to the day; with none, it is ended now (inside the notice window).
        graceEndsAt = account.graceEndsAt ?? now;
      }
    } else if (standingOf(account, now) !== 'good' && (!graceEndsAt || graceEndsAt < fresh)) {
      graceEndsAt = fresh;
    }
  }
  await tx.billingAccount.update({
    where: { organizationId: account.organizationId },
    data: { billedByOrgId: to, graceEndsAt, ...(planKey ? { planKey, status: 'CANCELED' as const } : {}) },
  });
  return { graceEndsAt, carried, planKey };
}

/**
 * After the hierarchy changes under an org (org.reparented): every org at or below
 * it whose payer is no longer above it stops being paid for. Its month so far stays
 * in the payer's pool, the stale link is cleared, and it gets the unlink grace.
 * Safe to run twice: a cleared link is not found again.
 */
export async function settleEndedLinks(orgId: string, now = new Date()): Promise<{ ended: string[] }> {
  const ids = [orgId, ...(await getDescendantIds(orgId))];
  const linked = await prisma.billingAccount.findMany({
    where: { organizationId: { in: ids }, billedByOrgId: { not: null } },
    select: { organizationId: true, billedByOrgId: true },
  });
  const ended: string[] = [];
  for (const link of linked) {
    if (await validPayer(link.organizationId, link.billedByOrgId!)) continue;
    if (await endInvalidLink(link.organizationId, link.billedByOrgId!, now)) ended.push(link.organizationId);
  }
  return { ended };
}

/**
 * Ends one org's link to a payer that no longer holds for it (deleted, no longer above it, or
 * itself billed through someone): the month so far stays in the payer's pool and the org gets the
 * unlink grace. Checked again under the lock, so a link an admin moved, or one valid again (a
 * closure rebuild that had not finished), is left alone. True when it ended the link.
 */
export async function endInvalidLink(organizationId: string, payerOrgId: string, now = new Date()): Promise<boolean> {
  const done = await prisma.$transaction(async (tx) => {
    await lockBillingLinks(tx);
    const account = await tx.billingAccount.findUnique({ where: { organizationId } });
    if (!account || account.billedByOrgId !== payerOrgId) return null;
    if (await validPayer(organizationId, payerOrgId, tx)) return null;
    return moveLink(tx, account, null, { carry: true, now });
  });
  if (!done) return false;
  // PUSH-7: the org now pays for itself, and the payer's pool lost it. Tracked, not awaited (it runs
  // in loops): the domain-event step awaits publishesSettled(), and waitUntil keeps the sweep's.
  // The admin's billing overview lists payer links too (PUSH-12).
  void publishTracked(topics.org(organizationId).billing, topics.org(organizationId).usage, topics.org(payerOrgId).billing, topics.org(payerOrgId).usage, topics.admin.billing);
  // Recorded here and in the job's result (the admin Jobs list, or the hygiene report).
  logger.warn('A payer link ended because the payer no longer holds; the org now uses its own account', 'billing', {
    organizationId,
    payerOrgId,
    carried: done.carried,
    graceEndsAt: done.graceEndsAt?.toISOString() ?? null,
    planKey: done.planKey,
  });
  return true;
}
