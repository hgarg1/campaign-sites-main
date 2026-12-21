/**
 * ADD-9: a preview is made on the live release of its day. When the live
 * site moves on (a publish, a rebuild, another addition), that preview would
 * put the old site back if it went live, so it is never approved as it is.
 *
 * `markStale` finds the site's previews and waiting approvals made on an
 * older live release, marks them STALE and cancels their open approval.
 * `refitStale` (lib/addition-refresh.ts, kept apart so this check loads no
 * model code) then puts the same written section on the new live spec, with
 * no model calls, when the request's page is exactly as it was: the result is
 * a fresh preview. If the page itself changed, the request stays STALE and
 * the requester is asked to look again.
 *
 * Callers: the additions routes when they list or show requests, and the
 * approve path before it decides (ADD-10), so a stale preview is caught
 * before anyone can act on it.
 */
import { start } from 'workflow/api';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { additionChanged } from '@/lib/live-publish';

// APPROVED too: an approval held for a person to publish is for the live site of its day.
// AWAITING_SIGNOFF too: staff sign off a preview of the live site of its day.
const MOVABLE = ['PREVIEW_READY', 'AWAITING_SIGNOFF', 'AWAITING_APPROVAL', 'APPROVED'] as const;

/** Marks the site's out-of-date previews STALE. Returns the ids marked. */
export async function markStale(websiteId: string): Promise<string[]> {
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { liveReleaseId: true } });
  const rows = await prisma.additionRequest.findMany({
    where: { websiteId, status: { in: [...MOVABLE] }, ...(site?.liveReleaseId ? { NOT: { baseReleaseId: site.liveReleaseId } } : {}) },
    select: { id: true, baseReleaseId: true },
  });
  const marked: string[] = [];
  const now = new Date();
  for (const row of rows) {
    const done = await prisma.$transaction(async (tx) => {
      const moved = await tx.additionRequest.updateMany({
        where: { id: row.id, websiteId, status: { in: [...MOVABLE] }, baseReleaseId: row.baseReleaseId },
        data: { status: 'STALE' },
      });
      if (moved.count !== 1) return false;
      await tx.releaseApproval.updateMany({
        where: { additionRequestId: row.id, websiteId, status: 'PENDING' },
        data: { status: 'CANCELLED', decidedAt: now, note: 'The live site changed after this preview was made.' },
      });
      return true;
    });
    if (done) {
      marked.push(row.id);
      additionChanged(row.id, websiteId);
    }
  }
  return marked;
}

/** How long a STALE request waits before its refresh is started again (a start that failed, or a run that died). */
export const REFRESH_RETRY_MS = 10 * 60 * 1000;

/**
 * STALE requests whose refresh should be (re)started: not ones a refresh
 * already found it could not do, and at most once per REFRESH_RETRY_MS each,
 * claimed by a conditional touch so concurrent readers start one.
 */
async function dueRefreshes(websiteId: string, now = new Date()): Promise<string[]> {
  const rows = await prisma.additionRequest.findMany({
    where: { websiteId, status: 'STALE', updatedAt: { lt: new Date(now.getTime() - REFRESH_RETRY_MS) } },
    select: { id: true, updatedAt: true, fit: true },
  });
  const due: string[] = [];
  for (const row of rows) {
    if ((row.fit as { refresh?: string } | null)?.refresh === 'page_changed') continue;
    const claimed = await prisma.additionRequest.updateMany({ where: { id: row.id, status: 'STALE', updatedAt: row.updatedAt }, data: { updatedAt: now } });
    if (claimed.count === 1) due.push(row.id);
  }
  return due;
}

/** Marks stale previews and starts their refresh. Never throws: callers are reads. */
export async function reconcileStale(websiteId: string): Promise<void> {
  try {
    const ids = [...(await markStale(websiteId)), ...(await dueRefreshes(websiteId))];
    for (const requestId of ids) {
      // Loaded here, not at the top: the workflow module pulls in the fit's step code.
      const { refreshAdditionWorkflow } = await import('@/workflows/addition-refresh');
      await start(refreshAdditionWorkflow, [{ requestId }]).catch((error) =>
        logger.warn('Could not start a stale addition refresh', 'provisioning', { requestId, error: error instanceof Error ? error.message : String(error) }),
      );
    }
  } catch (error) {
    logger.warn('Stale addition check failed', 'provisioning', { websiteId, error: error instanceof Error ? error.message : String(error) });
  }
}
