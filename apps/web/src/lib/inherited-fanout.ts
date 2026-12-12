/**
 * PW-305: when a parent org changes what its descendants inherit, their live
 * sites follow, with no model calls.
 *
 * What a site inherits into its release is the nearest ancestor's design lock
 * (direction, brand and accent colors; provisioning-core's site-design-lock).
 * The new release is the live release with the current lock applied, not a
 * build of the draft, so a campaign's unpublished edits never go live with a
 * rebrand. A site whose theme comes out the same is skipped; one with a build
 * running is skipped too (that build applies the lock itself).
 *
 * The release is verified like any other, then the site's go-live policy
 * decides: it publishes, or it is held and the org's admins are told it is
 * ready to publish.
 */
import {
  applySiteDesignLock,
  canonicalJson,
  createReleaseFromSpec,
  resolveSiteDesignLock,
  upgradeStoredSpec,
  verifyRelease,
} from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { goLiveAfterJob, type GoLiveOutcome } from '@/lib/go-live-policy';
import { notifyOrgAdmins } from '@/lib/org-notices';

export type RefreshOutcome = 'unchanged' | 'not_live' | 'building' | 'published' | 'held' | 'failed';

export interface FanOutDeps {
  verify: (releaseId: string) => Promise<{ ok: boolean; failures?: string[] }>;
  goLive: (input: { websiteId: string; releaseId: string; actorUserId: string }) => Promise<GoLiveOutcome>;
}

const defaultDeps: FanOutDeps = {
  verify: (releaseId) => verifyRelease(releaseId),
  goLive: goLiveAfterJob,
};

/** Sites below the org (never the org's own: a lock does not apply to the org that set it), live ones first. */
export async function inheritingSiteIds(orgId: string): Promise<string[]> {
  const below = await prisma.organizationAncestry.findMany({ where: { ancestorId: orgId, depth: { gt: 0 } }, select: { descendantId: true } });
  if (!below.length) return [];
  const sites = await prisma.website.findMany({
    // Not archived ones: they're never built again. A suspended one is kept current, so it comes
    // back with the design its organization now has.
    where: { organizationId: { in: below.map((b) => b.descendantId) }, liveReleaseId: { not: null }, mode: { not: 'ARCHIVED' } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return sites.map((s) => s.id);
}

export async function refreshInherited(websiteId: string, actorUserId: string | null, deps: FanOutDeps = defaultDeps): Promise<RefreshOutcome> {
  const site = await prisma.website.findUnique({
    where: { id: websiteId },
    select: { id: true, name: true, organizationId: true, activeRunId: true, mode: true, liveRelease: { select: { id: true, spec: true } } },
  });
  if (!site?.liveRelease || site.mode === 'ARCHIVED') return 'not_live';
  if (site.activeRunId) return 'building';

  const spec = upgradeStoredSpec(site.liveRelease.spec) as { theme?: Record<string, unknown> } & Record<string, unknown>;
  const lock = await resolveSiteDesignLock(site.organizationId);
  const theme = applySiteDesignLock(spec.theme ?? {}, lock);
  if (canonicalJson(theme) === canonicalJson(spec.theme ?? {})) return 'unchanged';

  const actor = actorUserId ?? 'system:inherited';
  const built = await createReleaseFromSpec(site.id, { ...spec, theme }, actor);
  if (!built.ok) {
    logger.warn('Inherited change: the site no longer validates', 'provisioning', { websiteId, reason: built.reason });
    return 'failed';
  }
  const releaseId = built.release.id;

  const verified = await deps.verify(releaseId);
  if (!verified.ok) {
    logger.warn('Inherited change: the new release failed verification', 'provisioning', { websiteId, releaseId, failures: verified.failures?.slice(0, 5) });
    return 'failed';
  }

  const outcome = await deps.goLive({ websiteId: site.id, releaseId, actorUserId: actor });
  if (outcome.live) return 'published';
  if (outcome.held) {
    await notifyOrgAdmins({
      type: 'WEBSITE_APPROVAL_REQUESTED',
      organizationId: site.organizationId,
      key: `inherited:${releaseId}`,
      title: `${site.name}: updated branding is ready to publish`,
      body: `${lock ? `${lock.sourceOrgName} changed the design every site below it uses.` : 'A parent organization changed the design its sites inherit.'} A new version of ${site.name} with that change is built and checked. It was not published automatically (${outcome.reason}), so it waits for someone who may publish.`,
      actionPath: `/tenant/${site.organizationId}/websites/${site.id}`,
      actionText: 'Review and publish',
      data: { websiteId: site.id, releaseId },
    });
    return 'held';
  }
  logger.warn('Inherited change: publishing failed', 'provisioning', { websiteId, releaseId, error: outcome.error.error });
  return 'failed';
}

export type FanOutTotals = Record<RefreshOutcome, number>;

export const emptyTotals = (): FanOutTotals => ({ unchanged: 0, not_live: 0, building: 0, published: 0, held: 0, failed: 0 });

/** One batch: each site on its own, so one failure does not stop the rest. */
export async function refreshInheritedBatch(websiteIds: string[], actorUserId: string | null, deps: FanOutDeps = defaultDeps): Promise<FanOutTotals> {
  const totals = emptyTotals();
  for (const id of websiteIds) {
    try {
      totals[await refreshInherited(id, actorUserId, deps)] += 1;
    } catch (error) {
      logger.error('Inherited change failed for a site', 'provisioning', error, { websiteId: id });
      totals.failed += 1;
    }
  }
  return totals;
}
