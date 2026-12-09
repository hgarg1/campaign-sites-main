/**
 * SEO-47: a fake or hijacked campaign site is the likeliest cause of a Safe
 * Browsing flag or a manual action against the whole platform domain. So a new
 * site stays out of search (noindex, no sitemap: the renderer reads
 * `identityPending`) until platform staff confirm that the candidate and the
 * office are real, from a public filing or by talking to the campaign. The
 * site is served normally meanwhile; only search engines are told to wait.
 *
 * Staff hear about each site once, when it first goes live unconfirmed (the
 * hourly `identityReviews` sweep). Confirming is audited and drops the
 * renderer's copies so the noindex goes at once.
 */
import { revalidateSite } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logSystemAdminAction } from '@/lib/audit-log';
import { logger } from '@/lib/logger';
import { notifyAdmins } from '@/lib/notifications';

export interface IdentityState {
  websiteId: string;
  confirmedAt: string | null;
  confirmedBy: string | null;
  live: boolean;
  testSite: boolean;
}

const SELECT = { id: true, name: true, slug: true, liveReleaseId: true, testSite: true, identityConfirmedAt: true, identityConfirmedBy: true, domains: { select: { hostname: true } } } as const;

/** Whether search engines should still be kept off this site. */
export const identityPending = (site: { testSite: boolean; identityConfirmedAt: Date | null }) => !site.testSite && site.identityConfirmedAt === null;

export async function getIdentity(websiteId: string): Promise<IdentityState | null> {
  const s = await prisma.website.findUnique({ where: { id: websiteId }, select: SELECT });
  return s && { websiteId: s.id, confirmedAt: s.identityConfirmedAt?.toISOString() ?? null, confirmedBy: s.identityConfirmedBy, live: s.liveReleaseId !== null, testSite: s.testSite };
}

/** Confirms (or withdraws) the candidate's identity. `evidence` says how: a filing id, a call. */
export async function setIdentity(
  websiteId: string,
  confirmed: boolean,
  actor: { userId: string; evidence: string },
): Promise<(IdentityState & { changed: boolean; purged: boolean | null }) | null> {
  const s = await prisma.website.findUnique({ where: { id: websiteId }, select: SELECT });
  if (!s) return null;
  if ((s.identityConfirmedAt !== null) === confirmed) return { ...(await getIdentity(websiteId))!, changed: false, purged: null };

  const now = new Date();
  await prisma.website.update({ where: { id: websiteId }, data: confirmed ? { identityConfirmedAt: now, identityConfirmedBy: actor.userId } : { identityConfirmedAt: null, identityConfirmedBy: null } });
  await logSystemAdminAction({
    action: confirmed ? 'WEBSITE_IDENTITY_CONFIRMED' : 'WEBSITE_IDENTITY_WITHDRAWN',
    resourceType: 'Website',
    resourceId: websiteId,
    resourceName: `${s.name} (${s.slug})`,
    changes: { identityConfirmed: { from: s.identityConfirmedAt !== null, to: confirmed } },
    justification: actor.evidence,
    performedBy: actor.userId,
    status: 'success',
  });
  let purged: boolean | null = null;
  if (s.liveReleaseId) {
    purged = await revalidateSite({ slug: s.slug, hostnames: s.domains.map((d) => d.hostname) }, { immediate: true });
    if (!purged) logger.warn('Renderer purge after an identity change failed; it shows within the hour', 'site-identity', { websiteId });
  }
  return { ...(await getIdentity(websiteId))!, changed: true, purged };
}

/** Hourly: tells platform staff, once per site, about live sites that wait for confirmation. */
export async function askForIdentityReviews(opts: { limit?: number } = {}): Promise<{ asked: number }> {
  const waiting = await prisma.website.findMany({
    where: { liveReleaseId: { not: null }, testSite: false, identityConfirmedAt: null },
    select: { id: true, name: true, slug: true },
    take: opts.limit ?? 50,
  });
  let asked = 0;
  for (const site of waiting) {
    const already = await prisma.notification.findFirst({ where: { type: 'SITE_IDENTITY_REVIEW', data: { path: ['websiteId'], equals: site.id } }, select: { id: true } });
    if (already) continue;
    await notifyAdmins({
      type: 'SITE_IDENTITY_REVIEW',
      title: `Confirm the candidate for ${site.name}`,
      body: `${site.name} (${site.slug}) is live but kept out of search until someone confirms the candidate and office are real, from a public filing or with the campaign.`,
      data: { websiteId: site.id, path: `/admin/portal/websites/${site.id}` },
    });
    asked++;
  }
  return { asked };
}
