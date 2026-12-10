/**
 * ADD-9: a preview is made on the live release of its day. When the live
 * site moves on (a publish, a rebuild, another addition), that preview would
 * put the old site back if it went live, so it is never approved as it is.
 *
 * `markStale` finds the site's previews and waiting approvals made on an
 * older live release, marks them STALE and cancels their open approval.
 * `refitStale` then puts the same written section on the new live spec, with
 * no model calls, when the request's page is exactly as it was: the result is
 * a fresh preview. If the page itself changed, the request stays STALE and
 * the requester is asked to look again.
 *
 * Callers: the additions routes when they list or show requests, and the
 * approve path before it decides (ADD-10), so a stale preview is caught
 * before anyone can act on it.
 */
import type { AdditionFitResult } from '@campaignsites/ai-pipeline';
import { canonicalJson, upgradeStoredSpec } from '@campaignsites/provisioning-core';
import { start } from 'workflow/api';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { assembleAddition, type AssembleDeps } from '@/lib/addition-assemble';

const MOVABLE = ['PREVIEW_READY', 'AWAITING_APPROVAL'] as const;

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
    if (done) marked.push(row.id);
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

type PageOf = { slug: string } & Record<string, unknown>;

export type RefreshOutcome = 'PREVIEW_READY' | 'page_changed' | 'FIT_FAILED' | 'gone';

/** Puts a STALE request's section on the new live spec, when its page is as it was. No model calls. */
export async function refitStale(requestId: string, deps: Partial<AssembleDeps> = {}): Promise<RefreshOutcome> {
  const request = await prisma.additionRequest.findUnique({ where: { id: requestId } });
  if (!request || request.status !== 'STALE' || !request.buildJobId || !request.baseReleaseId) return 'gone';
  const fit = request.fit as unknown as AdditionFitResult | null;
  if (fit?.kind !== 'section') return 'gone';
  const [old, site] = await Promise.all([
    prisma.siteRelease.findUnique({ where: { id: request.baseReleaseId }, select: { spec: true } }),
    prisma.website.findUnique({ where: { id: request.websiteId }, select: { liveRelease: { select: { spec: true } } } }),
  ]);
  if (!old || !site?.liveRelease) return 'gone';
  const pageIn = (spec: unknown) => ((upgradeStoredSpec(spec) as { pages: PageOf[] }).pages ?? []).find((p) => p.slug === request.pageSlug) ?? null;
  const before = pageIn(old.spec);
  const now = pageIn(site.liveRelease.spec);
  // The section was written from the page and from the site's facts (name, office, contact
  // email), so it is reused only when both are as they were.
  const siteOf = (spec: unknown) => canonicalJson((upgradeStoredSpec(spec) as { site?: unknown }).site ?? null);
  if (!before || !now || canonicalJson(before) !== canonicalJson(now) || siteOf(old.spec) !== siteOf(site.liveRelease.spec)) {
    await prisma.additionRequest.updateMany({
      where: { id: requestId, status: 'STALE', buildJobId: request.buildJobId },
      data: {
        fit: {
          ...(request.fit as object),
          refresh: 'page_changed',
          summary: 'The page or the site\u2019s details changed on the live site after the preview was made, so it could not be updated on its own. Withdraw this request and ask again.',
        },
      },
    });
    return 'page_changed';
  }
  const out = await assembleAddition(requestId, request.buildJobId, fit, { ...deps, from: 'STALE' });
  return out.status;
}
