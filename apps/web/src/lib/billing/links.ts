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
import { standingOf, validPayer } from '@/lib/billing/entitlements';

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
 * link held until now). Ending the link leaves an org whose own plan has ended 14 days.
 */
export async function moveLink(
  tx: Prisma.TransactionClient,
  account: BillingAccount,
  to: string | null,
  opts: { carry: boolean; now?: Date },
): Promise<{ graceEndsAt: Date | null; carried: { runs: number; spentUsd: number } | null }> {
  const now = opts.now ?? new Date();
  const carried = account.billedByOrgId && opts.carry ? await carryMemberMonth(tx, account.organizationId, account.billedByOrgId, now) : null;
  let graceEndsAt = account.graceEndsAt;
  if (to === null && account.billedByOrgId && standingOf(account, now) !== 'good') {
    const fresh = new Date(now.getTime() + UNLINK_GRACE_DAYS * DAY);
    if (!graceEndsAt || graceEndsAt < fresh) graceEndsAt = fresh;
  }
  await tx.billingAccount.update({ where: { organizationId: account.organizationId }, data: { billedByOrgId: to, graceEndsAt } });
  return { graceEndsAt, carried };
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
    const done = await prisma.$transaction(async (tx) => {
      await lockBillingLinks(tx);
      const account = await tx.billingAccount.findUnique({ where: { organizationId: link.organizationId } });
      // Changed since it was read (an admin moved it), or valid again (the closure rebuild that
      // ended it has finished putting the payer back): nothing to settle.
      if (!account || account.billedByOrgId !== link.billedByOrgId) return null;
      if (await validPayer(link.organizationId, link.billedByOrgId!)) return null;
      return moveLink(tx, account, null, { carry: true, now });
    });
    if (done) {
      ended.push(link.organizationId);
      // Recorded here and in the domain event's job result (the admin Jobs list).
      logger.warn('A payer link ended with a hierarchy change; the org now uses its own account', 'billing', {
        organizationId: link.organizationId,
        payerOrgId: link.billedByOrgId,
        carried: done.carried,
        graceEndsAt: done.graceEndsAt?.toISOString() ?? null,
      });
    }
  }
  return { ended };
}
