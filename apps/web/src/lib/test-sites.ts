/**
 * PW-415: marking a site as a test site, one built to test the platform rather
 * than for a real campaign. The renderer then shows a test-site banner and a
 * one-time notice on every page, titles every page "Test site", keeps the site
 * out of search engines, and the web app refuses its form submissions.
 *
 * Only platform admins set it (`system_admin_portal:websites:write`). Every
 * change is audited, and the renderer's cached copy of a live site is purged
 * at once so the notice appears, or goes, on the next request.
 */
import { revalidateSite } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logSystemAdminAction } from '@/lib/audit-log';
import { logger } from '@/lib/logger';

export interface TestSiteState {
  websiteId: string;
  testSite: boolean;
  live: boolean;
}

export async function getTestSite(websiteId: string): Promise<TestSiteState | null> {
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { id: true, testSite: true, liveReleaseId: true } });
  return site ? { websiteId: site.id, testSite: site.testSite, live: site.liveReleaseId !== null } : null;
}

export async function setTestSite(
  websiteId: string,
  testSite: boolean,
  actor: { userId: string; justification?: string },
): Promise<(TestSiteState & { changed: boolean; purged: boolean | null }) | null> {
  const site = await prisma.website.findUnique({
    where: { id: websiteId },
    select: { id: true, name: true, slug: true, testSite: true, liveReleaseId: true, domains: { select: { hostname: true } } },
  });
  if (!site) return null;
  const live = site.liveReleaseId !== null;
  if (site.testSite === testSite) return { websiteId, testSite, live, changed: false, purged: null };

  await prisma.website.update({ where: { id: websiteId }, data: { testSite } });
  await logSystemAdminAction({
    action: testSite ? 'WEBSITE_MARKED_TEST_SITE' : 'WEBSITE_UNMARKED_TEST_SITE',
    resourceType: 'Website',
    resourceId: websiteId,
    resourceName: `${site.name} (${site.slug})`,
    changes: { testSite: { from: site.testSite, to: testSite } },
    justification: actor.justification,
    performedBy: actor.userId,
    status: 'success',
  });

  // Nothing is cached for a site that has never been live.
  let purged: boolean | null = null;
  if (live) {
    purged = await revalidateSite({ slug: site.slug, hostnames: site.domains.map((d) => d.hostname) }, { immediate: true });
    if (!purged) logger.warn('Renderer purge after a test-site change failed; the change shows within the hour', 'test-sites', { websiteId });
  }
  return { websiteId, testSite, live, changed: true, purged };
}
