import { revalidateSite } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logSystemAdminAction } from '@/lib/audit-log';
import { logger } from '@/lib/logger';

/**
 * Archive a website from the admin portal (it replaces a "Delete" button that
 * deleted nothing). Nothing is deleted: the site's mode becomes ARCHIVED, which
 * the renderer serves as the site's pages under a "This campaign has ended"
 * line, without donations or forms (SEO-8), and archivedAt is stamped.
 * Releases, pages, submissions and domains are kept, so the change can be undone
 * in the database. The renderer's cached copy is purged at once.
 *
 * A suspended site is refused: archiving it would replace a takedown with the
 * "campaign has ended" page. The update is conditional on the mode read, so a
 * concurrent suspension is not overwritten.
 */

export type ArchiveResult =
  | { ok: true; archivedAt: Date; purged: boolean }
  | { ok: false; status: number; error: string };

export async function archiveWebsite(input: {
  websiteId: string;
  actorId: string;
  justification: string;
}): Promise<ArchiveResult> {
  const site = await prisma.website.findUnique({
    where: { id: input.websiteId },
    select: { id: true, name: true, slug: true, mode: true, domains: { where: { status: 'ACTIVE' }, select: { hostname: true } } },
  });

  const refuse = async (status: number, error: string): Promise<ArchiveResult> => {
    await logSystemAdminAction({
      action: 'WEBSITE_ARCHIVE_FAILED',
      resourceType: 'Website',
      resourceId: input.websiteId,
      resourceName: site?.name ?? `Website ${input.websiteId}`,
      performedBy: input.actorId,
      justification: input.justification,
      status: 'failure',
      errorMessage: error,
    });
    return { ok: false, status, error };
  };

  if (!site) return refuse(404, 'Website not found');
  if (site.mode === 'ARCHIVED') return refuse(409, 'This website is already archived');
  if (site.mode === 'SUSPENDED') return refuse(409, 'This website is suspended; lift the suspension before archiving it');

  const archivedAt = new Date();
  const { count } = await prisma.website.updateMany({
    where: { id: site.id, mode: site.mode },
    data: { mode: 'ARCHIVED', archivedAt, modeChangedAt: archivedAt },
  });
  if (count === 0) return refuse(409, 'The website changed while archiving; reload and try again');

  await logSystemAdminAction({
    action: 'WEBSITE_ARCHIVED',
    resourceType: 'Website',
    resourceId: site.id,
    resourceName: site.name,
    performedBy: input.actorId,
    justification: input.justification,
    status: 'success',
    changes: { mode: { from: site.mode, to: 'ARCHIVED' }, archivedAt: archivedAt.toISOString() },
  });

  const purged = await revalidateSite({ slug: site.slug, hostnames: site.domains.map((d) => d.hostname) }, { immediate: true });
  if (!purged) logger.warn('The renderer was not told the site was archived', 'admin-website-archive', { websiteId: site.id });

  return { ok: true, archivedAt, purged };
}
