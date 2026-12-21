/**
 * ADD-9: a STALE site addition's preview, rebuilt on the new live spec with
 * no model calls, when its page and the site's details are as they were
 * (lib/addition-stale.ts says when a preview goes stale).
 */
import type { AdditionFitResult } from '@campaignsites/ai-pipeline';
import { canonicalJson, upgradeStoredSpec } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { assembleAddition, type AssembleDeps } from '@/lib/addition-assemble';
import { additionChanged } from '@/lib/live-publish';

type PageOf = { slug: string } & Record<string, unknown>;

export type RefreshOutcome = 'PREVIEW_READY' | 'AWAITING_SIGNOFF' | 'page_changed' | 'FIT_FAILED' | 'gone';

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
  const sameSite = siteOf(old.spec) === siteOf(site.liveRelease.spec);
  // ADD-18: a new page was written for a page of its own; it is reused while its address is still free.
  const unchanged = request.newPage ? !now : !!before && !!now && canonicalJson(before) === canonicalJson(now);
  if (!unchanged || !sameSite) {
    await prisma.additionRequest.updateMany({
      where: { id: requestId, status: 'STALE', buildJobId: request.buildJobId },
      data: {
        fit: {
          ...(request.fit as object),
          refresh: 'page_changed',
          summary:
            request.newPage && now
              ? `The live site has a page at /${request.pageSlug} now, so this preview could not be updated on its own. Withdraw this request and ask again with another address.`
              : 'The page or the site\u2019s details changed on the live site after the preview was made, so it could not be updated on its own. Withdraw this request and ask again.',
        },
      },
    });
    await additionChanged(requestId, request.websiteId);
    return 'page_changed';
  }
  const out = await assembleAddition(requestId, request.buildJobId, fit, { ...deps, from: 'STALE' });
  return out.status;
}
