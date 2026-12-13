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
 * the ended notices, and a plan to buy on its billing page. Never more than the payer had: a
 * payer itself in grace passes on only what is left of its grace; a lapsed payer, none.
 */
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
    if (account.planKey === FREE_PLAN) {
      const payer = await tx.billingAccount.findUnique({
        where: { organizationId: account.billedByOrgId },
        select: { planKey: true, status: true, compedUntil: true, graceEndsAt: true },
      });
      if (payer && payer.planKey !== FREE_PLAN) {
        planKey = payer.planKey;
        const payerStanding = standingOf(payer, now);
        if (payerStanding === 'good') graceEndsAt = fresh;
        else if (payerStanding === 'grace' && payer.graceEndsAt) graceEndsAt = payer.graceEndsAt < fresh ? payer.graceEndsAt : fresh;
        else graceEndsAt = now; // ended at once, but a date in the notice window so its `ended` notice is sent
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
