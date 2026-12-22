/**
 * B11 (docs/BILLING_PLAN.md): an org whose plan stops including Salesforce and HubSpot sync keeps
 * syncing for 30 days, then its contributions are held. The hourly sweep (lib/billing/lifecycle)
 * marks when the plan stopped including it (`crmSyncLostAt`) and clears the mark when it includes
 * it again; contribution sync (lib/contribution-sync) asks here before sending.
 */
import { prisma } from '@/lib/database';
import { entitlements } from '@/lib/billing/entitlements';
import { publishTracked } from '@/lib/live-tracked';
import { topics } from '@/lib/live-topics';

/** How long sync carries on after the plan stops including it. */
export const CRM_KEEP_DAYS = 30;

/** When the org's CRM sync pauses, from when its plan stopped including it. */
export function crmPausesAt(lostAt: Date | null): Date | null {
  return lostAt ? new Date(lostAt.getTime() + CRM_KEEP_DAYS * 86_400_000) : null;
}

/**
 * Whether the org's contributions are held now: marked more than 30 days ago, and its plan (read
 * afresh, so an upgrade takes effect at once) still does not include sync.
 */
export async function crmSyncPaused(organizationId: string, now: Date): Promise<boolean> {
  const account = await prisma.billingAccount.findUnique({ where: { organizationId }, select: { crmSyncLostAt: true } });
  const pauses = crmPausesAt(account?.crmSyncLostAt ?? null);
  if (!pauses || pauses > now) return false;
  if (!(await entitlements(organizationId, now)).features.crmSync) return true;
  // The plan includes it again: the held contributions go out now, in their order, without waiting
  // for the hourly sweep (which clears the mark).
  await resumeCrmSync(organizationId).catch(() => 0);
  return false;
}

/** Sends the org's held contributions again: its plan includes CRM sync once more. */
export async function resumeCrmSync(organizationId: string): Promise<number> {
  const { count } = await prisma.contributionEvent.updateMany({
    where: { organizationId, syncStatus: 'paused' },
    data: { syncStatus: 'pending', syncError: null, nextAttemptAt: null, lockedUntil: null },
  });
  if (count) {
    void publishTracked(topics.org(organizationId).contributions);
    const { startContributionSync } = await import('@/lib/contribution-sync');
    await startContributionSync(organizationId);
  }
  return count;
}
